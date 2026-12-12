import { z } from 'zod'
import { 维护操作日志, 维护操作日志模式 } from '../../model/offline-version/offline-maintenance'
import {
  升级日志,
  升级日志模式,
  当前指针,
  当前指针模式,
  数据库槽,
  数据库槽模式,
  旧版本登记模式,
  旧版本缓存名,
  框架库名称,
  框架库表名,
  框架库键,
  版本号,
  版本登记,
  版本登记模式,
  运行日志,
  运行日志模式,
} from '../../model/offline-version/offline-version'

// 框架库 (IndexedDB) 的封装. 页面, Worker, 启动器都可使用. 读出的记录一律经契约模式校验

let 库版本 = 1
// 运行日志与维护操作日志都滚动保留最近这么多条 (写入时裁剪)
export let 日志保留条数 = 1000

export type 事务操作 =
  | { 仓库: 'kv'; 类型: '写入'; 键: string; 值: unknown }
  | { 仓库: 'kv'; 类型: '删除'; 键: string }
  | { 仓库: 'versions'; 类型: '写入'; 值: 版本登记 }
  | { 仓库: 'versions'; 类型: '删除'; 键: 版本号 }
  | { 仓库: 'slots'; 类型: '写入'; 值: 数据库槽 }
  | { 仓库: 'slots'; 类型: '删除'; 键: string }

function 等待请求<T>(请求: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    请求.onsuccess = (): void => resolve(请求.result)
    请求.onerror = (): void => reject(请求.error ?? new Error('IndexedDB 请求失败'))
  })
}

function 等待事务(事务: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    事务.oncomplete = (): void => resolve()
    事务.onerror = (): void => reject(事务.error ?? new Error('IndexedDB 事务失败'))
    事务.onabort = (): void => reject(事务.error ?? new Error('IndexedDB 事务被中止'))
  })
}

export class 离线存储 {
  private 数据库: Promise<IDBDatabase | undefined> | undefined

  public constructor(private readonly 项目标识: string) {}

  /** 打开框架库. 框架库不存在且不允许创建时返回 undefined (不会留下空库) */
  private 打开(允许创建: boolean): Promise<IDBDatabase | undefined> {
    if (this.数据库 !== undefined) {
      return this.数据库.then((库) => {
        if (库 === undefined && 允许创建 === true) {
          this.数据库 = undefined
          return this.打开(允许创建)
        }
        return 库
      })
    }
    let 打开任务 = new Promise<IDBDatabase | undefined>((resolve, reject) => {
      let 请求 = indexedDB.open(框架库名称(this.项目标识), 库版本)
      let 已确认不存在 = false
      请求.onupgradeneeded = (事件): void => {
        if (允许创建 === false && 事件.oldVersion === 0) {
          已确认不存在 = true
          请求.transaction?.abort()
          return
        }
        let 库 = 请求.result
        if (库.objectStoreNames.contains(框架库表名.键值) === false) 库.createObjectStore(框架库表名.键值)
        if (库.objectStoreNames.contains(框架库表名.版本登记) === false)
          库.createObjectStore(框架库表名.版本登记, { keyPath: 'version' })
        if (库.objectStoreNames.contains(框架库表名.数据库槽) === false)
          库.createObjectStore(框架库表名.数据库槽, { keyPath: 'id' })
        if (库.objectStoreNames.contains(框架库表名.运行日志) === false)
          库.createObjectStore(框架库表名.运行日志, { autoIncrement: true })
        if (库.objectStoreNames.contains(框架库表名.维护日志) === false)
          库.createObjectStore(框架库表名.维护日志, { autoIncrement: true })
      }
      请求.onsuccess = (): void => {
        let 库 = 请求.result
        库.onversionchange = (): void => {
          库.close()
          this.数据库 = undefined
        }
        resolve(库)
      }
      请求.onerror = (): void => {
        if (已确认不存在 === true) {
          resolve(undefined)
          return
        }
        reject(请求.error ?? new Error('无法打开框架库'))
      }
      请求.onblocked = (): void => reject(new Error('框架库被其他连接阻塞, 无法打开'))
    })
    this.数据库 = 打开任务
    return 打开任务.catch((错误: unknown) => {
      this.数据库 = undefined
      throw 错误
    })
  }

  private async 要求数据库(): Promise<IDBDatabase> {
    let 库 = await this.打开(true)
    if (库 === undefined) throw new Error('框架库无法创建')
    return 库
  }

  private async 读键值<T>(键: string, 模式: z.ZodType<T>): Promise<T | undefined> {
    let 库 = await this.打开(false)
    if (库 === undefined) return undefined
    let 值: unknown = await 等待请求(库.transaction(框架库表名.键值, 'readonly').objectStore(框架库表名.键值).get(键))
    if (值 === undefined) return undefined
    return 模式.parse(值)
  }

  private async 读全部<T>(表名: string, 模式: z.ZodType<T>): Promise<T[]> {
    let 库 = await this.打开(false)
    if (库 === undefined) return []
    let 全部: unknown = await 等待请求(库.transaction(表名, 'readonly').objectStore(表名).getAll())
    return z.array(模式).parse(全部)
  }

  public 读当前指针(): Promise<当前指针 | undefined> {
    return this.读键值(框架库键.当前指针, 当前指针模式)
  }

  public 读升级日志(): Promise<升级日志 | undefined> {
    return this.读键值(框架库键.升级日志, 升级日志模式)
  }

  public 读启动器协议版本(): Promise<number | undefined> {
    return this.读键值(框架库键.启动器协议, z.number().int().positive())
  }

  public 读全部版本登记(): Promise<版本登记[]> {
    return this.读全部(框架库表名.版本登记, 版本登记模式)
  }

  public async 读版本登记(版本: 版本号): Promise<版本登记 | undefined> {
    let 库 = await this.打开(false)
    if (库 === undefined) return undefined
    let 值: unknown = await 等待请求(
      库.transaction(框架库表名.版本登记, 'readonly').objectStore(框架库表名.版本登记).get(版本),
    )
    if (值 === undefined) return undefined
    return 版本登记模式.parse(值)
  }

  public 读全部数据库槽(): Promise<数据库槽[]> {
    return this.读全部(框架库表名.数据库槽, 数据库槽模式)
  }

  public async 读数据库槽(槽id: string): Promise<数据库槽 | undefined> {
    let 库 = await this.打开(false)
    if (库 === undefined) return undefined
    let 值: unknown = await 等待请求(
      库.transaction(框架库表名.数据库槽, 'readonly').objectStore(框架库表名.数据库槽).get(槽id),
    )
    if (值 === undefined) return undefined
    return 数据库槽模式.parse(值)
  }

  private async 读最近记录(表名: string, 条数: number): Promise<unknown[]> {
    let 库 = await this.打开(false)
    if (库 === undefined) return []
    let 结果: unknown[] = []
    await new Promise<void>((resolve, reject) => {
      let 游标请求 = 库.transaction(表名, 'readonly').objectStore(表名).openCursor(null, 'prev')
      游标请求.onsuccess = (): void => {
        let 游标 = 游标请求.result
        if (游标 === null || 结果.length >= 条数) {
          resolve()
          return
        }
        结果.push(游标.value as unknown)
        游标.continue()
      }
      游标请求.onerror = (): void => reject(游标请求.error ?? new Error(`读取日志失败: ${表名}`))
    })
    return 结果
  }

  /** 最近的运行日志, 最新的在前 */
  public async 读最近运行日志(条数: number): Promise<运行日志[]> {
    return z.array(运行日志模式).parse(await this.读最近记录(框架库表名.运行日志, 条数))
  }

  /** 最近的维护操作日志, 最新的在前 */
  public async 读最近维护日志(条数: number): Promise<维护操作日志[]> {
    return z.array(维护操作日志模式).parse(await this.读最近记录(框架库表名.维护日志, 条数))
  }

  /** 追加一条日志并在同一事务里把超出保留条数的最旧记录删掉 */
  private async 追加滚动日志(表名: string, 记录: unknown): Promise<void> {
    let 库 = await this.要求数据库()
    let 事务 = 库.transaction(表名, 'readwrite')
    let 仓库 = 事务.objectStore(表名)
    仓库.add(记录)
    let 总数请求 = 仓库.count()
    总数请求.onsuccess = (): void => {
      let 超出 = 总数请求.result - 日志保留条数
      if (超出 <= 0) return
      let 游标请求 = 仓库.openCursor()
      let 已删 = 0
      游标请求.onsuccess = (): void => {
        let 游标 = 游标请求.result
        if (游标 === null || 已删 >= 超出) return
        游标.delete()
        已删++
        游标.continue()
      }
    }
    await 等待事务(事务)
  }

  public async 追加运行日志(记录: 运行日志): Promise<void> {
    await this.追加滚动日志(框架库表名.运行日志, 运行日志模式.parse(记录))
  }

  public async 追加维护日志(记录: 维护操作日志): Promise<void> {
    await this.追加滚动日志(框架库表名.维护日志, 维护操作日志模式.parse(记录))
  }

  /**
   * 在一个事务内读取, 变换并写回升级日志 (读改写不会被其他上下文插入).
   * 日志不存在或 id 不符时报错, 变换结果经契约校验
   */
  public async 更新升级日志(日志id: string, 变换: (旧: 升级日志) => 升级日志): Promise<升级日志> {
    let 库 = await this.要求数据库()
    let 事务 = 库.transaction(框架库表名.键值, 'readwrite')
    let 仓库 = 事务.objectStore(框架库表名.键值)
    let 结果: 升级日志 | undefined
    let 失败: unknown
    let 读取 = 仓库.get(框架库键.升级日志)
    读取.onsuccess = (): void => {
      try {
        let 原始: unknown = 读取.result
        if (原始 === undefined) throw new Error('升级日志不存在')
        let 旧 = 升级日志模式.parse(原始)
        if (旧.id !== 日志id) throw new Error(`升级日志已变化: 期望 ${日志id}, 实际 ${旧.id}`)
        let 新 = 升级日志模式.parse(变换(旧))
        仓库.put(新, 框架库键.升级日志)
        结果 = 新
      } catch (错误) {
        失败 = 错误
        事务.abort()
      }
    }
    try {
      await 等待事务(事务)
    } catch (错误) {
      throw 失败 ?? 错误
    }
    if (结果 === undefined) throw new Error('更新升级日志没有产生结果')
    return 结果
  }

  /** 在一个 IndexedDB 事务里同时写入或删除多个仓库. 任何一步失败整体回滚 */
  public async 提交事务(操作列表: 事务操作[]): Promise<void> {
    if (操作列表.length === 0) return
    let 库 = await this.要求数据库()
    let 涉及仓库 = Array.from(new Set(操作列表.map((操作) => 操作.仓库)))
    // 先校验再开事务, 避免校验失败时留下半个事务
    let 已校验 = 操作列表.map((操作): 事务操作 => {
      switch (操作.仓库) {
        case 'kv':
          return 操作
        case 'versions':
          return 操作.类型 === '写入' ? { ...操作, 值: 版本登记模式.parse(操作.值) } : 操作
        case 'slots':
          return 操作.类型 === '写入' ? { ...操作, 值: 数据库槽模式.parse(操作.值) } : 操作
      }
    })
    let 事务 = 库.transaction(涉及仓库, 'readwrite')
    for (let 操作 of 已校验) {
      let 仓库 = 事务.objectStore(操作.仓库)
      switch (操作.类型) {
        case '写入':
          if (操作.仓库 === 'kv') 仓库.put(操作.值, 操作.键)
          else 仓库.put(操作.值)
          break
        case '删除':
          仓库.delete(操作.键)
          break
      }
    }
    await 等待事务(事务)
  }

  /**
   * 启动器协议 2 的幂等升级: 给没有 cacheName 的旧登记补上按旧规则推导的缓存名 (旧启动器每个版本一个固定缓存名).
   * 读到的记录先按旧契约校验, 补完后再按新契约校验; 整个过程在一个事务里, 已经有 cacheName 的记录不动. 返回补了几条
   */
  public async 补全旧版本登记缓存名(): Promise<number> {
    let 库 = await this.打开(false)
    if (库 === undefined) return 0
    let 事务 = 库.transaction(框架库表名.版本登记, 'readwrite')
    let 仓库 = 事务.objectStore(框架库表名.版本登记)
    let 数量 = 0
    let 失败: unknown
    await new Promise<void>((resolve) => {
      let 游标请求 = 仓库.openCursor()
      游标请求.onsuccess = (): void => {
        let 游标 = 游标请求.result
        if (游标 === null) {
          resolve()
          return
        }
        try {
          let 原始: unknown = 游标.value
          if (typeof 原始 === 'object' && 原始 !== null && 'cacheName' in 原始) {
            版本登记模式.parse(原始)
          } else {
            let 旧 = 旧版本登记模式.parse(原始)
            游标.update(版本登记模式.parse({ ...旧, cacheName: 旧版本缓存名(this.项目标识, 旧.version) }))
            数量++
          }
          游标.continue()
        } catch (错误) {
          失败 = 错误
          事务.abort()
          resolve()
        }
      }
      游标请求.onerror = (): void => {
        失败 = 游标请求.error ?? new Error('读取版本登记失败')
        resolve()
      }
    })
    try {
      await 等待事务(事务)
    } catch (错误) {
      throw 失败 ?? 错误
    }
    if (失败 !== undefined) throw 失败
    return 数量
  }

  public 关闭(): void {
    let 当前 = this.数据库
    this.数据库 = undefined
    void 当前?.then((库) => 库?.close())
  }
}
