import { 项目标识 } from '../../../app/meta-info'
import {
  框架库名称,
  检查可升级,
  比较版本号,
  清单文件名,
  清单签名文件名,
  版本列表文件名,
  版本列表模式,
  版本列表签名文件名,
  版本号,
  版本清单模式,
  版本登记,
  版本目录,
  生成版本缓存名,
} from '../../../model/offline-version/offline-version'
import { 核对版本缓存, 版本缓存地址 } from '../offline-cache-check'
import { 读取签名公钥列表 } from '../offline-config'
import { 拉取已签名JSON, 计算sha256 } from '../offline-crypto'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 升级意图存储键, 升级页文件名, 升级频道名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'
import {
  广播操作取消,
  执行提交后收尾,
  持有版本操作锁,
  版本操作被占用提示,
  独占运行锁并执行,
} from '../offline-version-op'

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

async function 读取在线版本列表(作用域: string): Promise<{ latest: 版本号 }> {
  return await 拉取已签名JSON(
    `${作用域}${版本列表文件名}`,
    `${作用域}${版本列表签名文件名}`,
    读取签名公钥列表(),
    版本列表模式,
  )
}

function 跳转到升级页(作用域: string, 目标版本: 版本号): void {
  sessionStorage.setItem(升级意图存储键, JSON.stringify({ to: 目标版本, empty: false, at: Date.now() }))
  let 地址 = new URL(升级页文件名, 作用域)
  地址.searchParams.set('to', 目标版本)
  地址.searchParams.set('empty', '0')
  location.assign(地址)
}

export async function 升级为最新版本(作用域: string, 存储: 离线存储): Promise<string | undefined> {
  let 版本列表 = await 读取在线版本列表(作用域)
  let [指针, 登记列表] = await Promise.all([存储.读当前指针(), 存储.读全部版本登记()])

  if (指针 === undefined) {
    if (confirm(`当前尚未安装任何版本，服务器最新版本为 ${版本列表.latest}。是否立即跳转到首页安装？`) === false) {
      return '已取消安装'
    }
    location.replace(作用域)
    return undefined
  }

  let 已登记版本 = 登记列表.map((项): 版本号 => 项.version)
  let 不可升级原因 = 检查可升级(版本列表.latest, 指针.version, 已登记版本)
  if (不可升级原因 !== undefined || 比较版本号(版本列表.latest, 指针.version) <= 0) {
    return `当前已是最新版本（${指针.version}），无需升级`
  }

  let 确认 = confirm(
    `发现服务器最新版本 ${版本列表.latest}（当前版本：${指针.version}）。\n\n升级前会自动备份当前数据库并在新槽预演迁移，失败可回退；切换后需重新登录。是否立即升级？`,
  )
  if (确认 === false) return '已取消升级'
  跳转到升级页(作用域, 版本列表.latest)
  return undefined
}

async function 下载并校验文件到缓存(
  作用域: string,
  版本: 版本号,
  文件列表: ReadonlyArray<{ path: string; sha256: string; size: number }>,
  缓存名: string,
  报告进度: (文字: string) => void,
): Promise<void> {
  await caches.delete(缓存名)
  let 缓存 = await caches.open(缓存名)
  let 序号 = 0
  for (let 文件 of 文件列表) {
    序号 += 1
    if (序号 % 10 === 0 || 序号 === 文件列表.length) {
      报告进度(`正在从服务器下载并校验文件 (${String(序号)}/${String(文件列表.length)})...`)
    }
    let 地址 = 版本缓存地址(作用域, 版本, 文件.path)
    let 响应 = await fetch(地址, { cache: 'no-store' })
    if (响应.ok === false) throw new Error(`下载文件失败 (${String(响应.status)}): ${文件.path}`)
    let 字节 = await 响应.arrayBuffer()
    if (字节.byteLength !== 文件.size) throw new Error(`文件大小不一致: ${文件.path}`)
    let 哈希 = await 计算sha256(字节)
    if (哈希 !== 文件.sha256) throw new Error(`文件校验和不一致: ${文件.path}`)
    let 头 = new Headers(响应.headers)
    await 缓存.put(地址, new Response(字节, { status: 200, headers: 头 }))
  }
}

export async function 重置当前版本(作用域: string, 存储: 离线存储, 报告进度: (文字: string) => void): Promise<string> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) {
    throw new Error('当前尚未安装任何版本，请先点击“升级为最新版本”或回到首页安装')
  }

  let 版本列表 = await 读取在线版本列表(作用域)
  if (版本列表.latest !== 指针.version) {
    throw new Error(
      `当前版本（${指针.version}）不是服务器最新版本（${版本列表.latest}），不能在线重置，请先升级为最新版本`,
    )
  }

  let 确认 = confirm(
    `将从服务器重新下载并校验当前版本 ${指针.version} 的全部程序文件以修复缓存，不会删除或修改任何数据库数据。\n\n是否继续？`,
  )
  if (确认 === false) return '已取消重置当前版本'

  let 目录 = `${作用域}${版本目录(指针.version)}`
  let 清单 = await 拉取已签名JSON(`${目录}${清单文件名}`, `${目录}${清单签名文件名}`, 读取签名公钥列表(), 版本清单模式)
  if (清单.version !== 指针.version) {
    throw new Error(`服务器清单版本（${清单.version}）与当前版本（${指针.version}）不一致`)
  }

  let 频道 = new BroadcastChannel(升级频道名)
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<string> => {
      let 操作id = crypto.randomUUID()
      let 已登记 = await 存储.读版本登记(指针.version)
      try {
        let 说明 = await 独占运行锁并执行(频道, 操作id, async (): Promise<string> => {
          let 新缓存名 = 生成版本缓存名(项目标识, 指针.version)
          let 新登记: 版本登记 = {
            version: 指针.version,
            installedAt: 已登记?.installedAt ?? Date.now(),
            manifest: 清单,
            verified: true,
            cacheName: 新缓存名,
          }
          try {
            await 下载并校验文件到缓存(作用域, 指针.version, 清单.files, 新缓存名, 报告进度)
            报告进度('正在核对新缓存完整性...')
            let 核对 = await 核对版本缓存(作用域, 新登记)
            if (核对.结果 !== '一致') throw new Error(`新缓存核对未通过: ${核对.问题.join('; ')}`)
            await 存储.提交事务([{ 仓库: 'versions', 类型: '写入', 值: 新登记 }])
          } catch (错误) {
            await caches.delete(新缓存名)
            throw 错误
          }
          let 旧缓存说明 = ''
          if (已登记 !== undefined) {
            try {
              await caches.delete(已登记.cacheName)
            } catch (错误) {
              旧缓存说明 = `，但旧缓存 ${已登记.cacheName} 删除失败（${取说明(错误)}），稍后会被清理`
            }
          }
          return `已从服务器重新同步并校验当前版本 ${指针.version}（${String(清单.files.length)} 个文件），数据库未受影响${旧缓存说明}`
        })
        await 执行提交后收尾('通知页面解冻', (): void => 广播操作取消(频道, 操作id, undefined, '重置当前版本已完成'))
        await 记录维护操作(存储, '重置当前版本', 说明, true)
        return 说明
      } catch (错误) {
        广播操作取消(频道, 操作id, undefined, 取说明(错误))
        await 记录维护操作(存储, '重置当前版本', 取说明(错误), false)
        throw 错误
      }
    })
    if (锁结果.被占用 === true) throw new Error(版本操作被占用提示)
    return 锁结果.值
  } finally {
    频道.close()
  }
}

function 删除IndexedDB数据库(名称: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let 请求 = indexedDB.deleteDatabase(名称)
    请求.onsuccess = (): void => resolve()
    请求.onerror = (): void => reject(请求.error ?? new Error(`删除数据库 ${名称} 失败`))
    请求.onblocked = (): void => {
      reject(new Error(`数据库 ${名称} 正在被其他页面占用，请先关闭本应用的所有其他标签页后再重试`))
    }
  })
}

export async function 彻底重置离线应用(作用域: string, 存储: 离线存储): Promise<string | undefined> {
  let 第一次确认 = confirm(
    '【危险操作】彻底重置将永久删除：\n' +
      '1. 所有已安装的离线程序版本与缓存；\n' +
      '2. 所有本地 SQLite 数据库（全部话题、导图、设置与日志）；\n' +
      '3. 本机登录状态与离线启动器注册。\n\n' +
      '重置后无法恢复！建议先在上方“历史数据存档”导出备份。是否继续？',
  )
  if (第一次确认 === false) return '已取消彻底重置'
  if (confirm('再确认一次：真的要彻底清空所有本地版本和数据并重新开始吗？') === false) {
    return '已取消彻底重置'
  }

  let 频道 = new BroadcastChannel(升级频道名)
  let 操作id = crypto.randomUUID()
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<void> => {
      await 独占运行锁并执行(频道, 操作id, async (): Promise<void> => {
        let 槽列表 = await 存储.读全部数据库槽()
        let 框架库 = 框架库名称(项目标识)
        存储.关闭()

        let 待删库名 = new Set<string>([框架库])
        for (let 槽 of 槽列表) 待删库名.add(槽.fileName)
        if (typeof indexedDB.databases === 'function') {
          for (let 项 of await indexedDB.databases()) {
            if (项.name !== undefined && (项.name === 框架库 || 项.name.startsWith(项目标识) === true)) {
              待删库名.add(项.name)
            }
          }
        }

        for (let 库名 of 待删库名) {
          await 删除IndexedDB数据库(库名)
        }

        for (let 缓存名 of await caches.keys()) {
          if (缓存名.startsWith(`${项目标识}-`) === true || 缓存名.startsWith('offline-') === true) {
            await caches.delete(缓存名)
          }
        }

        for (let 索引 = localStorage.length - 1; 索引 >= 0; 索引 -= 1) {
          let 键 = localStorage.key(索引)
          if (键 !== null && 键.startsWith(`${项目标识}-`) === true) {
            localStorage.removeItem(键)
          }
        }
        sessionStorage.clear()

        if ('serviceWorker' in navigator) {
          let 注册列表 = await navigator.serviceWorker.getRegistrations()
          for (let 注册 of 注册列表) {
            if (注册.scope === 作用域) await 注册.unregister()
          }
        }
      })
    })
    if (锁结果.被占用 === true) throw new Error(版本操作被占用提示)
    location.replace(作用域)
    return undefined
  } catch (错误) {
    广播操作取消(频道, 操作id, undefined, 取说明(错误))
    throw 错误
  } finally {
    频道.close()
  }
}
