/// <reference lib="webworker" />

import { 项目标识 } from '../../../app/meta-info'
import {
  启动器协议版本,
  框架库键,
  清单总大小,
  清单文件名,
  清单签名文件名,
  版本列表文件名,
  版本列表模式,
  版本列表签名文件名,
  版本号,
  版本清单,
  版本清单模式,
  版本目录,
  生成版本缓存名,
} from '../../../model/offline-version/offline-version'
import { 读取初始数据库文件名, 读取签名公钥列表 } from '../offline-config'
import { 拉取已签名JSON, 计算sha256 } from '../offline-crypto'
import { 升级锁名, 安装进度, 安装进度频道名 } from '../offline-protocol'
import { 存储, 获得作用域, 记录日志 } from './launcher-context'

let 并发下载数 = 6
// 数据库副本等额外开销的余量系数, 防止刚好写满
let 空间余量系数 = 1.1

let 进度频道: BroadcastChannel | undefined
function 广播(进度: 安装进度): void {
  进度频道 ??= new BroadcastChannel(安装进度频道名)
  进度频道.postMessage(进度)
}

/** 检查剩余空间是否够用. 需要字节为预计新增占用 (版本包, 数据库副本等), 内部再乘余量系数 */
export async function 检查空间(预计字节: number): Promise<void> {
  let 估算 = await navigator.storage.estimate()
  if (估算.quota === undefined || 估算.usage === undefined)
    throw new Error('浏览器无法估算存储空间, 无法确认能否完整安装')
  let 需要 = Math.ceil(预计字节 * 空间余量系数)
  let 剩余 = 估算.quota - 估算.usage
  if (剩余 < 需要) throw new Error(`存储空间不足: 需要约 ${需要} 字节, 剩余 ${剩余} 字节`)
}

async function 下载并校验文件(基础地址: string, 文件: 版本清单['files'][number], 缓存: Cache): Promise<void> {
  let 地址 = new URL(文件.path, 基础地址).href
  let 响应 = await fetch(地址, { cache: 'no-store' })
  if (响应.ok === false) throw new Error(`下载失败 (${响应.status}): ${文件.path}`)
  let 内容 = await 响应.arrayBuffer()
  if (内容.byteLength !== 文件.size)
    throw new Error(`文件大小不符: ${文件.path} (清单 ${文件.size}, 实际 ${内容.byteLength})`)
  if ((await 计算sha256(内容)) !== 文件.sha256) throw new Error(`文件校验失败: ${文件.path}`)
  // 只保留 content-type, 其余头 (含 content-encoding) 不带入缓存
  let 头 = new Headers()
  let 类型 = 响应.headers.get('content-type')
  if (类型 !== null) 头.set('content-type', 类型)
  await 缓存.put(地址, new Response(内容, { status: 200, headers: 头 }))
}

export async function 下载版本包(清单: 版本清单, 基础地址: string, 缓存名: string): Promise<void> {
  await caches.delete(缓存名)
  let 缓存 = await caches.open(缓存名)
  let 总字节 = 清单总大小(清单)
  let 完成字节 = 0
  let 完成文件 = 0
  let 下一个 = 0
  // 任何一个文件失败后, 其他并发的下载不再领新文件, 也不再广播进度: 否则迟到的进度会盖掉页面上的失败提示
  let 已失败 = false
  let 汇报 = (): void => {
    if (已失败 === true) return
    广播({
      type: '进度',
      phase: '下载文件',
      doneBytes: 完成字节,
      totalBytes: 总字节,
      doneFiles: 完成文件,
      totalFiles: 清单.files.length,
    })
  }
  汇报()
  let 工作 = async (): Promise<void> => {
    for (;;) {
      let 文件 = 清单.files[下一个++]
      if (文件 === undefined || 已失败 === true) return
      try {
        await 下载并校验文件(基础地址, 文件, 缓存)
      } catch (错误) {
        已失败 = true
        throw 错误
      }
      完成字节 += 文件.size
      完成文件++
      汇报()
    }
  }
  // 等全部并发下载收尾后再抛出失败, 调用方随后删除缓存时就不会再有迟到的写入
  let 结果们 = await Promise.allSettled(Array.from({ length: Math.min(并发下载数, 清单.files.length) }, 工作))
  for (let 结果 of 结果们) {
    if (结果.status === 'rejected') throw 结果.reason
  }
}

export function 广播阶段(phase: Extract<安装进度, { type: '进度' }>['phase'], 清单?: 版本清单): void {
  广播({
    type: '进度',
    phase,
    doneBytes: 0,
    totalBytes: 清单 === undefined ? 0 : 清单总大小(清单),
    doneFiles: 0,
    totalFiles: 清单?.files.length ?? 0,
  })
}

/** 拉取并验签最新版本的版本列表与清单, 不下载版本包 */
export async function 拉取最新版本清单(): Promise<{ 版本: 版本号; 清单: 版本清单; 版本根: string }> {
  let 公钥列表 = 读取签名公钥列表()
  let 根 = 获得作用域().href
  广播阶段('验证签名')
  let 版本列表 = await 拉取已签名JSON(`${根}${版本列表文件名}`, `${根}${版本列表签名文件名}`, 公钥列表, 版本列表模式)
  let 版本 = 版本列表.latest
  let 版本根 = `${根}${版本目录(版本)}`
  let 清单 = await 拉取已签名JSON(`${版本根}${清单文件名}`, `${版本根}${清单签名文件名}`, 公钥列表, 版本清单模式)
  if (清单.version !== 版本) throw new Error(`版本清单的版本号 ${清单.version} 与版本列表 ${版本} 不一致`)
  if (清单.minLauncherProtocol > 启动器协议版本)
    throw new Error(`该版本需要启动器协议 ${清单.minLauncherProtocol}, 当前为 ${启动器协议版本}, 请先更新启动器`)
  return { 版本, 清单, 版本根 }
}

async function 执行安装(): Promise<版本号> {
  let 已有指针 = await 存储.读当前指针()
  if (已有指针 !== undefined) return 已有指针.version

  let 初始数据库文件名 = 读取初始数据库文件名()
  let { 版本, 清单, 版本根 } = await 拉取最新版本清单()

  广播阶段('检查空间', 清单)
  await 检查空间(清单总大小(清单))

  // 每次安装都用新的不可变缓存名; 登记里的 cacheName 才是启动器取文件的依据
  let 缓存名 = 生成版本缓存名(项目标识, 版本)
  try {
    await 下载版本包(清单, 版本根, 缓存名)
    广播阶段('写入记录', 清单)
    let 现在 = Date.now()
    let 槽id = crypto.randomUUID()
    // 版本登记, 数据库槽, 当前指针在同一个事务里提交
    await 存储.提交事务([
      {
        仓库: 'versions',
        类型: '写入',
        值: { version: 版本, installedAt: 现在, manifest: 清单, verified: true, cacheName: 缓存名 },
      },
      {
        仓库: 'slots',
        类型: '写入',
        值: { id: 槽id, fileName: 初始数据库文件名, version: 版本, createdAt: 现在, reason: '首次安装' },
      },
      { 仓库: 'kv', 类型: '写入', 键: 框架库键.当前指针, 值: { version: 版本, slotId: 槽id, switchedAt: 现在 } },
    ])
  } catch (错误) {
    await caches.delete(缓存名)
    throw 错误
  }
  return 版本
}

/**
 * 首次安装. 调用方应通过 串行执行 调用, 结果通过返回值和广播通知.
 * 全程持有升级锁 (版本操作锁): 下载期间新缓存还没有登记, 另一个启动器实例的残留缓存清理只在能拿到升级锁时才动手, 不会误删它.
 * 拿锁后重新检查是否已安装 (排队期间可能已有别的实例装完)
 */
export async function 首次安装(): Promise<版本号> {
  try {
    let 版本 = await navigator.locks.request(升级锁名, { mode: 'exclusive' }, 执行安装)
    await 记录日志('info', `首次安装完成: ${版本}`)
    广播({ type: '完成', version: 版本 })
    return 版本
  } catch (错误) {
    let 说明 = 错误 instanceof Error ? 错误.message : String(错误)
    await 记录日志('error', `首次安装失败: ${说明}`)
    广播({ type: '失败', message: 说明 })
    throw 错误
  }
}
