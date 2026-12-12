/// <reference lib="webworker" />

// 启动器 (Service Worker). 只负责版本路由, 缓存与恢复, 不含业务代码

import { 启动器协议版本, 外壳清单文件名, 外壳清单模式 } from '../../../model/offline-version/offline-version'
import { 从路径解析版本, 启动器响应, 启动器脚本文件名, 启动器请求模式, 页面探测消息类型 } from '../offline-protocol'
import { 串行执行, 存储, 当前外壳缓存名, 获得作用域, 获得启动器脚本相对路径, 记录日志 } from './launcher-context'
import { 首次安装 } from './launcher-install'
import { 升级旧版本登记, 恢复未完成的升级, 清理残留缓存, 记录启动器协议 } from './launcher-maintenance'
import { 确保已尝试恢复 } from './launcher-recovery-once'
import { 尝试接管请求 } from './launcher-routes'
import { 升级下载 } from './launcher-upgrade'

declare let self: ServiceWorkerGlobalScope

// 已激活的启动器被唤醒时 (不一定触发 activate) 立即排一次恢复, 必须在任何下载任务排队之前.
// 新启动器刚安装或在等待激活时脚本也会被求值, 此时旧启动器仍在服务页面, 绝不能提前升级旧登记 (旧启动器读不懂新记录), 所以只在已激活时排
if (self.serviceWorker.state === 'activated') void 确保已尝试恢复()

async function 安装外壳缓存(): Promise<void> {
  let 根 = 获得作用域().href
  let 清单响应 = await fetch(`${根}${外壳清单文件名}`, { cache: 'no-store' })
  if (清单响应.ok === false) throw new Error(`下载外壳清单失败 (${清单响应.status})`)
  let 清单 = 外壳清单模式.parse(await 清单响应.json())
  let 缓存名 = 当前外壳缓存名()
  await caches.delete(缓存名)
  let 缓存 = await caches.open(缓存名)
  try {
    let 自身 = 获得启动器脚本相对路径()
    for (let 路径 of 清单.files) {
      if (路径 === 自身 || 路径 === 启动器脚本文件名) continue
      let 地址 = new URL(路径, 根).href
      let 响应 = await fetch(地址, { cache: 'reload' })
      if (响应.ok === false) throw new Error(`下载外壳文件失败 (${响应.status}): ${路径}`)
      await 缓存.put(地址, 响应)
    }
  } catch (错误) {
    await caches.delete(缓存名)
    throw 错误
  }
}

self.addEventListener('install', (事件) => {
  事件.waitUntil(
    (async (): Promise<void> => {
      await 安装外壳缓存()
      // 首次安装直接激活; 已有旧启动器时等旧页面全部关闭后再激活
      if (self.registration.active === null) await self.skipWaiting()
    })(),
  )
})

async function 启动时维护(): Promise<void> {
  await 记录启动器协议()
  await 清理残留缓存({ 清理其他外壳缓存: true })
  await 恢复未完成的升级()
}

self.addEventListener('activate', (事件) => {
  事件.waitUntil(
    (async (): Promise<void> => {
      // 协议升级必须先于接管页面: 之后页面发来的请求读到的登记都已是新契约
      await 串行执行(升级旧版本登记)
      await self.clients.claim()
      await 串行执行(启动时维护)
    })(),
  )
})

self.addEventListener('fetch', (事件) => {
  尝试接管请求(事件)
})

let 探测超时毫秒 = 1500

function 探测窗口响应(窗口: WindowClient): Promise<boolean> {
  return new Promise((resolve) => {
    let 通道 = new MessageChannel()
    let 定时器 = setTimeout(() => {
      通道.port1.close()
      resolve(false)
    }, 探测超时毫秒)
    通道.port1.onmessage = (): void => {
      clearTimeout(定时器)
      通道.port1.close()
      resolve(true)
    }
    窗口.postMessage({ type: 页面探测消息类型 }, [通道.port2])
  })
}

/** 业务页面 (地址在 v/<版本>/ 下, 注入了运行锁引导脚本) 里没有在时限内回复探测的那些: 被冻结的后台页面或脚本卡死的页面 */
async function 列出无响应业务页面(): Promise<Array<{ url: string; visible: boolean }>> {
  let 窗口们 = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  let 业务窗口们 = 窗口们.filter((窗口) => 从路径解析版本(new URL(窗口.url).pathname) !== undefined)
  let 结果 = await Promise.all(业务窗口们.map(async (窗口) => ({ 窗口, 有响应: await 探测窗口响应(窗口) })))
  return 结果
    .filter((项) => 项.有响应 === false)
    .map((项) => ({ url: 项.窗口.url, visible: 项.窗口.visibilityState === 'visible' }))
}

async function 处理请求消息(数据: unknown): Promise<启动器响应> {
  let 请求 = 启动器请求模式.parse(数据)
  // 保证恢复和旧登记升级排在后面任何下载任务之前
  await 确保已尝试恢复()
  switch (请求.type) {
    case '查询状态': {
      // 页面启动时顺便尝试恢复, 覆盖启动器一直活着但升级页已崩溃的情况
      void 串行执行(恢复未完成的升级)
      let 指针 = await 存储.读当前指针()
      return {
        kind: '状态',
        protocol: 启动器协议版本,
        installed: 指针 !== undefined,
        ...(指针 === undefined ? {} : { currentVersion: 指针.version }),
      }
    }
    case '首次安装': {
      let 版本 = await 串行执行(首次安装)
      return { kind: '安装完成', version: 版本 }
    }
    case '升级下载': {
      let 结果 = await 串行执行(() => 升级下载(请求.journalId))
      return { kind: '升级下载完成', downloadedNew: 结果.downloadedNew }
    }
    case '报告启动成功':
      // 启动器一直活着时升级页被关闭, 不会触发唤醒时的恢复. 业务页面每次启动都会报告, 顺便尝试恢复一次:
      // 恢复只在能立即拿到升级锁 (没有活着的升级页) 时才动手, 不会误伤进行中的升级
      void 串行执行(恢复未完成的升级)
      return { kind: '已处理' }
    case '列出无响应页面':
      return { kind: '无响应页面', pages: await 列出无响应业务页面() }
    case '记录运行日志':
      await 记录日志(请求.level, 请求.message, 请求.source)
      return { kind: '已处理' }
  }
}

self.addEventListener('message', (事件) => {
  let 任务 = 处理请求消息(事件.data).catch(
    (错误: unknown): 启动器响应 => ({ kind: '失败', error: 错误 instanceof Error ? 错误.message : String(错误) }),
  )
  let 端口 = 事件.ports[0]
  // 带端口的请求必须回复; 不带端口的 (如健康脚本) 只需要执行
  事件.waitUntil(
    任务.then((响应) => {
      if (端口 !== undefined) 端口.postMessage(响应)
      else if (响应.kind === '失败') console.error('启动器处理消息失败', 响应.error)
    }),
  )
})
