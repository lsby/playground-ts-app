import { 项目标识 } from '../../../app/meta-info'
import type { 维护操作日志 } from '../../../model/offline-version/offline-maintenance'
import {
  升级失败类型,
  升级失败类型模式,
  检查可升级,
  比较版本号,
  版本列表文件名,
  版本列表模式,
  版本列表签名文件名,
  版本号,
} from '../../../model/offline-version/offline-version'
import { 请求启动器 } from '../../offline/offline-channel'
import { 读取签名公钥列表 } from '../../offline/offline-config'
import { 拉取已签名JSON } from '../../offline/offline-crypto'
import { 监听离线事件 } from '../../offline/offline-events'
import {
  列出版本与槽,
  执行删除,
  检查回退前置,
  清理孤立槽文件,
  版本与槽列表,
  规划一键清理,
  规划删除槽,
  规划删除版本,
} from '../../offline/offline-manage'
import {
  升级意图存储键,
  升级成功日志前缀,
  升级未完成日志,
  升级消息模式,
  升级页文件名,
  升级频道名,
  启动成功事件名,
  回退意图存储键,
  恢复页文件名,
} from '../../offline/offline-protocol'
import { 启动运行锁协调, 读取校验日志id } from '../../offline/offline-run-lock'
import { 启动运行日志收集 } from '../../offline/offline-runtime-log'
import { 离线存储 } from '../../offline/offline-store'
import { 持有版本操作锁, 版本操作被占用提示 } from '../../offline/offline-version-op'
import { 导出独立运行程序, 探测默认平台, 独立平台列表, type 独立程序平台 } from '../../offline/shell/standalone-export'
import { API管理器 } from './api-manager'

export type { 离线事件表 } from '../../offline/offline-events'
export { 探测默认平台, 独立平台列表 }
export type { 独立程序平台 }

export type 离线状态 =
  | { 启用: false }
  | { 启用: true; 已安装: false; 已登记版本: 版本号[] }
  | { 启用: true; 已安装: true; 当前版本: 版本号; 已登记版本: 版本号[] }

export type 更新检查结果 =
  | { 有新版本: false; 最新版本: 版本号 }
  | { 有新版本: true; 最新版本: 版本号; 本地最高版本: 版本号 }

export type 上次升级失败 = { 时间: number; 类型: 升级失败类型; 说明: string }

export type { 槽条目, 版本与槽列表, 版本条目 } from '../../offline/offline-manage'

export type 清理结果 = { 删除版本数: number; 删除槽数: number; 腾出字节: number }

export type 存储占用 = { 已用字节: number; 配额字节: number; 已持久化: boolean }

let 存储 = new 离线存储(项目标识)
let 已报告启动成功 = false
let 运行锁协调已启动 = false

type 开发模拟模块 = typeof import('../../offline/offline-dev-mock')
let 开发模拟缓存: Promise<开发模拟模块 | undefined> | undefined

function 获取开发模拟器(): Promise<开发模拟模块 | undefined> {
  if (process.env['NODE_ENV'] === 'development' && process.env['BUILD_TARGET'] === 'pure-frontend') {
    开发模拟缓存 ??= import('../../offline/offline-dev-mock')
    return 开发模拟缓存
  }
  return Promise.resolve(undefined)
}

/** 页面是否被启动器控制. 普通 Web 与开发模式下恒为 false */
function 获得启动器(): ServiceWorker | undefined {
  if ('serviceWorker' in navigator === false) return undefined
  return navigator.serviceWorker.controller ?? undefined
}

/**
 * 令牌代数: 登录写入令牌时记下当时当前指针的 switchedAt. 令牌存在但代数与当前指针不同, 说明它是切换数据库之前登录的, 清除.
 * 每个页面都各自比较 (清除本页内存里的令牌和 localStorage), 不依赖 "只有一个页面能取走的标记". 页面启动时, 以及每次取得运行锁时调用
 */
async function 清除过期的登录令牌(): Promise<void> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) return
  API管理器.清除过期令牌(指针.switchedAt)
}

/** 被启动器控制且不是校验模式的页面, 全程以 shared 持有运行锁, 供升级时独占. 运行锁由启动器注入的内联脚本先取得, 这里接管它 */
function 确保运行锁协调(): void {
  if (运行锁协调已启动 === true || 获得启动器() === undefined) return
  运行锁协调已启动 = true
  启动运行锁协调({ 取得锁后: 清除过期的登录令牌 })
}

if (获得启动器() !== undefined && 读取校验日志id() === undefined) {
  // 注册为 API 管理器的启动前置任务, 保证在任何接口请求读取令牌之前完成; 设置令牌时也记下当前代数
  API管理器.设置令牌代数提供者(async (): Promise<number | undefined> => (await 存储.读当前指针())?.switchedAt)
  API管理器.添加启动前置任务(清除过期的登录令牌())
  // 页面错误与未处理的 Promise 拒绝写入运行日志 (进入诊断包). 普通 Web 与开发模式没有启动器控制, 不会走到这里
  启动运行日志收集('页面', 存储)
  // 模块初始化就接管运行锁, 不等到 查询状态 或 报告启动成功
  确保运行锁协调()
}

async function 在版本操作锁内<T>(任务: () => Promise<T>): Promise<T> {
  let 结果 = await 持有版本操作锁(任务)
  if (结果.被占用 === true) throw new Error(版本操作被占用提示)
  return 结果.值
}

async function 读取已登记版本(): Promise<版本号[]> {
  let 列表 = (await 存储.读全部版本登记()).map((登记) => 登记.version)
  return 列表.sort(比较版本号)
}

function 提取升级返回路径(作用域: string): string | undefined {
  if (location.href.startsWith(作用域) === false) return undefined
  let 相对路径 = location.href.slice(作用域.length)
  if (相对路径.startsWith('v/') === false) return undefined
  return 相对路径
}

export let 离线管理器 = {
  /** 监听离线事件 (版本已切换, 升级阶段变化, 升级已取消), 返回取消监听的函数 */
  监听: 监听离线事件,

  async 查询状态(): Promise<离线状态> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) return 模拟.模拟查询状态()
      return { 启用: false }
    }
    确保运行锁协调()
    let [指针, 已登记版本] = await Promise.all([存储.读当前指针(), 读取已登记版本()])
    if (指针 === undefined) return { 启用: true, 已安装: false, 已登记版本 }
    return { 启用: true, 已安装: true, 当前版本: 指针.version, 已登记版本 }
  },

  /** 业务版本启动成功后调用. 未被启动器控制时不做任何事 */
  async 报告启动成功(): Promise<void> {
    let 启动器 = 获得启动器()
    if (启动器 === undefined || 已报告启动成功 === true) return
    确保运行锁协调()
    let 校验日志id = 读取校验日志id()
    if (校验日志id !== undefined) {
      // 升级校验模式 (隐藏 iframe): 先确认数据库已完成复制, 迁移和完整性检查, 再通知升级页
      let { 请求纯前端命令 } = await import('./pure-frontend-client')
      let 结果 = await 请求纯前端命令({ command: 'verify-ready' })
      if (Reflect.get(结果, 'status') !== 'success') throw new Error(`升级校验未通过: ${JSON.stringify(结果)}`)
      已报告启动成功 = true
      window.dispatchEvent(new Event(启动成功事件名))
      let 频道 = new BroadcastChannel(升级频道名)
      频道.postMessage(升级消息模式.parse({ type: '校验页启动成功', journalId: 校验日志id }))
      频道.close()
      return
    }
    已报告启动成功 = true
    window.dispatchEvent(new Event(启动成功事件名))
    try {
      await 请求启动器(启动器, { type: '报告启动成功' }, 10000)
    } catch (错误) {
      // 窗口事件已派发, 页面已确认启动; 通知启动器失败不应中断页面
      console.error('通知启动器启动成功失败', 错误)
    }
  },

  /** 拉取并验签 versions.json, 只用于提示, 不下载 */
  async 检查更新(): Promise<更新检查结果 | undefined> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) return 模拟.模拟检查更新()
      return undefined
    }
    let 根 = (await navigator.serviceWorker.ready).scope
    let 版本列表 = await 拉取已签名JSON(
      `${根}${版本列表文件名}`,
      `${根}${版本列表签名文件名}`,
      读取签名公钥列表(),
      版本列表模式,
    )
    let 已登记版本 = await 读取已登记版本()
    let 最高 = 已登记版本[已登记版本.length - 1]
    let 指针 = await 存储.读当前指针()
    // 防降级: 必须高于当前使用的版本, 且不低于本地已登记的最高版本.
    // 升级失败后可能留着已下载的新版本, 所以不能只和最高版本比较, 否则永远不会再提示升级
    if (最高 !== undefined && 指针 !== undefined && 检查可升级(版本列表.latest, 指针.version, 已登记版本) === undefined)
      return { 有新版本: true, 最新版本: 版本列表.latest, 本地最高版本: 最高 }
    return { 有新版本: false, 最新版本: 版本列表.latest }
  },

  async 查询存储占用(): Promise<存储占用 | undefined> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) return 模拟.模拟查询存储占用()
      return undefined
    }
    let 估算 = await navigator.storage.estimate()
    if (估算.usage === undefined || 估算.quota === undefined) throw new Error('浏览器无法估算存储占用')
    return { 已用字节: 估算.usage, 配额字节: 估算.quota, 已持久化: await navigator.storage.persisted() }
  },

  /** 申请持久存储, 返回是否已授予. 未启用离线时返回 false */
  async 申请持久存储(): Promise<boolean> {
    if (获得启动器() === undefined) return false
    return await navigator.storage.persist()
  },

  /**
   * 发起升级: 跳转到框架自带的升级页, 由它完成下载, 独占, 复制数据库, 迁移, 校验和提交, 全程不依赖业务版本.
   * 空数据库为 true 时新版本用空数据库启动, 旧版本和旧数据原样保留 (用于数据与新版本不兼容的情况).
   * 业务应先让用户确认. 没有新版本时抛出错误
   */
  async 升级(选项: { 空数据库: boolean }): Promise<void> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) {
        模拟.模拟升级()
        return
      }
    }
    let 检查结果 = await 离线管理器.检查更新()
    if (检查结果 === undefined) throw new Error('当前页面未被离线启动器控制, 无法升级')
    if (检查结果.有新版本 === false) throw new Error('没有可升级的新版本')
    let 作用域 = (await navigator.serviceWorker.ready).scope
    let 返回路径 = 提取升级返回路径(作用域)
    // 升级页只接受这里写入的一次性意图, 别人构造的链接不能直接触发升级
    sessionStorage.setItem(
      升级意图存储键,
      JSON.stringify({
        to: 检查结果.最新版本,
        empty: 选项.空数据库,
        at: Date.now(),
        ...(返回路径 !== undefined ? { returnTo: 返回路径 } : {}),
      }),
    )
    let 地址 = new URL(升级页文件名, 作用域)
    地址.searchParams.set('to', 检查结果.最新版本)
    地址.searchParams.set('empty', 选项.空数据库 ? '1' : '0')
    location.assign(地址)
  },

  /** 列出所有版本 (大小, 是否当前, 绑定的槽) 和数据库槽 (大小, 绑定版本, 用途, 是否当前) */
  async 列出版本与槽(): Promise<版本与槽列表> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) return 模拟.模拟列出版本与槽()
      throw new Error('当前页面未被离线启动器控制')
    }
    return await 列出版本与槽(存储)
  },

  /**
   * 删除版本. 当前版本不能删. 保留槽为 false 时连同绑定的槽一起删; 为 true 时只删版本包,
   * 保留下来的槽之后只能导出, 不能切换. 另一个版本操作正在进行时抛出错误. 业务应先让用户确认
   */
  async 删除版本(版本: 版本号, 选项: { 保留槽: boolean }): Promise<{ 腾出字节: number }> {
    if (获得启动器() === undefined) throw new Error('当前页面未被离线启动器控制')
    return await 在版本操作锁内(async () => {
      let 计划 = 规划删除版本(await 列出版本与槽(存储), 版本, 选项.保留槽)
      await 执行删除(存储, 计划)
      return { 腾出字节: 计划.可腾出字节 }
    })
  },

  /** 删除数据库槽 (连同 IndexedDB 文件). 当前槽不能删 */
  async 删除槽(槽id: string): Promise<{ 腾出字节: number }> {
    if (获得启动器() === undefined) throw new Error('当前页面未被离线启动器控制')
    return await 在版本操作锁内(async () => {
      let 计划 = 规划删除槽(await 列出版本与槽(存储), 槽id)
      await 执行删除(存储, 计划)
      return { 腾出字节: 计划.可腾出字节 }
    })
  },

  /** 一键清理: 删除所有非当前的版本和槽 (含升级失败后保留的从未使用的版本). 业务必须先二次确认 */
  async 一键清理(): Promise<清理结果> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) return 模拟.模拟一键清理()
      throw new Error('当前页面未被离线启动器控制')
    }
    return await 在版本操作锁内(async () => {
      let 计划 = 规划一键清理(await 列出版本与槽(存储))
      await 执行删除(存储, 计划)
      await 清理孤立槽文件(存储, 项目标识)
      return { 删除版本数: 计划.版本.length, 删除槽数: 计划.槽id.length, 腾出字节: 计划.可腾出字节 }
    })
  },

  /**
   * 回退到一个数据库槽 (版本由槽决定, 槽绑定的版本必须仍在). 跳转到恢复页执行, 不复制数据:
   * 当前槽原样保留, 以后可以切回来. 数据是该槽保存时的样子, 切换后需要重新登录. 业务应先让用户确认
   */
  async 回退(槽id: string): Promise<void> {
    if (获得启动器() === undefined) throw new Error('当前页面未被离线启动器控制')
    // 提前检查, 让业务界面能直接提示原因; 恢复页执行时还会再检查一次
    await 检查回退前置(存储, 槽id)
    let 作用域 = (await navigator.serviceWorker.ready).scope
    sessionStorage.setItem(回退意图存储键, JSON.stringify({ slotId: 槽id, at: Date.now() }))
    let 地址 = new URL(恢复页文件名, 作用域)
    地址.searchParams.set('rollback', 槽id)
    location.assign(地址)
  },

  /** 将当前已安装的离线版本打包为单文件独立运行程序 */
  async 导出当前离线程序(
    平台: 独立程序平台,
    包含当前数据库: boolean,
  ): Promise<{ 文件名: string; 内容: Blob; 包含数据库: boolean; 文件数: number }> {
    if (获得启动器() === undefined) throw new Error('当前页面未被离线启动器控制')
    let 作用域 = (await navigator.serviceWorker.ready).scope
    let 结果 = await 导出独立运行程序(作用域, 平台, 包含当前数据库)
    switch (结果.结果) {
      case '成功':
        return { 文件名: 结果.文件名, 内容: 结果.内容, 包含数据库: 结果.包含数据库, 文件数: 结果.文件数 }
      case '被占用':
      case '失败':
        throw new Error(结果.说明)
    }
  },

  /** 打开恢复页 (回退, 导出备份, 导入备份, 清理空间都可在其中操作). 地址参数不会触发任何操作 */
  async 打开恢复页(): Promise<void> {
    if (获得启动器() === undefined) {
      let 模拟 = await 获取开发模拟器()
      if (模拟 !== undefined && 模拟.是开发模拟已启用() === true) {
        await 模拟.模拟打开恢复页(存储, new URL('.', location.href).href)
        return
      }
      throw new Error('当前页面未被离线启动器控制')
    }
    location.assign(new URL(恢复页文件名, (await navigator.serviceWorker.ready).scope))
  },

  /** 导出诊断包: 跳转到恢复页, 在其中勾选是否附带数据库后导出 (诊断包在恢复页生成, 不依赖业务版本) */
  async 导出诊断包(): Promise<void> {
    await 离线管理器.打开恢复页()
  },

  /** 应用补丁: 跳转到恢复页, 选择开发者签名的补丁文件, 验签并确认后应用. 未签名的补丁只能在维护台高级模式运行 */
  async 应用补丁(): Promise<void> {
    await 离线管理器.打开恢复页()
  },

  /** 安装离线安装包: 跳转到恢复页, 选择离线安装包文件安装或修复版本 */
  async 安装离线安装包(): Promise<void> {
    await 离线管理器.打开恢复页()
  },

  /** 读取最近的维护操作日志 (补丁, 安装包, 回退, 备份, 维护台等), 最新的在前 */
  async 读取维护操作日志(条数: number = 100): Promise<维护操作日志[]> {
    if (获得启动器() === undefined) throw new Error('当前页面未被离线启动器控制')
    return await 存储.读最近维护日志(条数)
  },

  /** 导出备份: 跳转到恢复页, 在槽列表中选择要导出的槽 */
  async 导出备份(): Promise<void> {
    await 离线管理器.打开恢复页()
  },

  /** 导入备份: 跳转到恢复页, 选择备份文件. 只会新增一个数据库槽, 不覆盖现有数据 */
  async 导入备份(): Promise<void> {
    await 离线管理器.打开恢复页()
  },

  /** 读取最近一次升级失败的原因; 之后升级成功过, 或从未失败过时返回 undefined */
  async 读取上次失败原因(): Promise<上次升级失败 | undefined> {
    for (let 日志 of await 存储.读最近运行日志(200)) {
      if (日志.source !== '升级') continue
      if (日志.message.startsWith(升级成功日志前缀) === true) return undefined
      if (日志.message.startsWith(升级未完成日志) === true) return { 时间: 日志.at, 类型: '临时性', 说明: 日志.message }
      let 匹配 = /^升级失败 \[(临时性|必然性)\] ([\s\S]*)$/u.exec(日志.message)
      if (匹配 !== null) {
        let 类型 = 升级失败类型模式.parse(匹配[1])
        return { 时间: 日志.at, 类型, 说明: 匹配[2] ?? '' }
      }
    }
    return undefined
  },
}
