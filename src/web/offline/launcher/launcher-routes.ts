/// <reference lib="webworker" />

import {
  外壳清单文件名,
  校验放行阶段,
  清单文件名,
  清单签名文件名,
  版本列表文件名,
  版本列表签名文件名,
  版本号模式,
  版本目录,
  版本目录前缀,
} from '../../../model/offline-version/offline-version'
import { 恢复页文件名, 校验查询参数名 } from '../offline-protocol'
import { 存储, 当前外壳缓存名, 获得作用域, 获得启动器脚本相对路径, 记录日志 } from './launcher-context'
import { 注入健康脚本 } from './launcher-health'
import { 确保已尝试恢复 } from './launcher-recovery-once'

declare let self: ServiceWorkerGlobalScope

// 这些文件属于框架自身的网络请求, 启动器不介入 (不调用 respondWith)
function 是框架网络文件(相对路径: string): boolean {
  if (相对路径 === 版本列表文件名 || 相对路径 === 版本列表签名文件名 || 相对路径 === 外壳清单文件名) return true
  if (相对路径 === 获得启动器脚本相对路径()) return true
  if (相对路径.startsWith(版本目录前缀) === true) {
    let 文件名 = 相对路径.split('/').pop()
    return 文件名 === 清单文件名 || 文件名 === 清单签名文件名
  }
  return false
}

/** 同步决定是否接管请求; 接管时调用 respondWith, 返回 true */
export function 尝试接管请求(事件: FetchEvent): boolean {
  let 请求 = 事件.request
  if (请求.method !== 'GET') return false
  let 地址 = new URL(请求.url)
  // 跨域请求 (AI 接口等) 不处理
  if (地址.origin !== self.location.origin) return false
  let 作用域 = 获得作用域()
  if (地址.pathname.startsWith(作用域.pathname) === false) return false
  let 相对路径 = 地址.pathname.slice(作用域.pathname.length)
  if (是框架网络文件(相对路径) === true) return false
  事件.respondWith(处理请求(请求, 地址, 相对路径))
  return true
}

function 跳转(目标: string): Response {
  return Response.redirect(目标, 302)
}

function 恢复页地址(): string {
  return `${获得作用域().href}${恢复页文件名}`
}

async function 处理请求(请求: Request, 地址: URL, 相对路径: string): Promise<Response> {
  try {
    await 确保已尝试恢复()
    if (相对路径 === '' || 相对路径 === 'index.html') return await 处理入口(请求, 地址, 相对路径)
    if (相对路径.startsWith(版本目录前缀) === true) return await 处理版本文件(请求, 地址, 相对路径)
    return await 处理外壳文件(请求, 地址)
  } catch (错误) {
    await 记录日志('error', `处理请求失败: ${地址.pathname}: ${错误 instanceof Error ? 错误.message : String(错误)}`)
    throw 错误
  }
}

async function 处理入口(请求: Request, 地址: URL, 相对路径: string): Promise<Response> {
  if (相对路径 === '' && 地址.search === '?recovery') return 跳转(恢复页地址())
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) {
    // 未安装: 走网络取外壳引导页, 离线时退回外壳缓存里的引导页
    try {
      return await fetch(请求)
    } catch (错误) {
      let 缓存的 = await caches.match(`${获得作用域().href}index.html`, { cacheName: 当前外壳缓存名() })
      if (缓存的 !== undefined) return 缓存的
      throw 错误
    }
  }
  let 登记 = await 存储.读版本登记(指针.version)
  if (登记 === undefined) {
    await 记录日志('error', `当前指针指向未登记的版本 ${指针.version}, 进入恢复页`)
    return 跳转(恢复页地址())
  }
  return 跳转(`${获得作用域().href}${版本目录(指针.version)}${登记.manifest.entry}${地址.search}`)
}

/** 升级校验: 只有升级日志存在, 目标版本与地址一致, 阶段在放行范围内, 且地址带着日志 id 时, 才放行对非当前版本的导航 */
async function 允许校验导航(地址: URL, 版本: string): Promise<boolean> {
  let 日志id = 地址.searchParams.get(校验查询参数名)
  if (日志id === null) return false
  let 日志 = await 存储.读升级日志()
  return 日志 !== undefined && 日志.id === 日志id && 日志.toVersion === 版本 && 校验放行阶段.includes(日志.stage)
}

async function 处理版本文件(请求: Request, 地址: URL, 相对路径: string): Promise<Response> {
  let 余下 = 相对路径.slice(版本目录前缀.length)
  let 斜杠位置 = 余下.indexOf('/')
  let 版本文本 = 斜杠位置 < 0 ? 余下 : 余下.slice(0, 斜杠位置)
  let 文件部分 = 斜杠位置 < 0 ? '' : 余下.slice(斜杠位置 + 1)
  let 版本结果 = 版本号模式.safeParse(版本文本)
  if (版本结果.success === false) return await fetch(请求)
  let 版本 = 版本结果.data
  let 是导航 = 请求.mode === 'navigate'
  // 校验参数只允许出现在本次升级目标的有效校验导航里. 普通页面必须移除它再加载,
  // 否则业务启动脚本会跳过运行锁, 使页面在升级独占期间仍能写入当前数据库.
  let 指针 = await 存储.读当前指针()
  let 是校验导航 =
    是导航 === true && 指针 !== undefined && 指针.version !== 版本 && (await 允许校验导航(地址, 版本)) === true
  if (是导航 === true && 地址.searchParams.has(校验查询参数名) === true && 是校验导航 === false) {
    let 普通地址 = new URL(地址.href)
    普通地址.searchParams.delete(校验查询参数名)
    return 跳转(普通地址.href)
  }
  // 导航请求先按当前指针处理 (不管该版本是否登记): 旧书签, 历史记录指向已删除的版本时, 也落到当前版本的同一页面.
  // 否则离线时会网络失败, 联网时又会取到服务器上的版本, 与运行锁核对版本后的刷新形成循环
  if (是导航 === true && 指针 !== undefined && 指针.version !== 版本 && 是校验导航 === false)
    return 跳转(`${获得作用域().href}${版本目录(指针.version)}${文件部分}${地址.search}`)

  let 登记 = await 存储.读版本登记(版本)
  // 未登记的版本目录不是启动器管理的内容, 走网络 (非导航请求和合法的升级校验导航)
  if (登记 === undefined) return await fetch(请求)

  let 文件路径 = 文件部分 === '' || 文件部分.endsWith('/') ? `${文件部分}index.html` : 文件部分
  let 目标 = new URL(地址.href)
  目标.pathname = `${获得作用域().pathname}${版本目录(版本)}${文件路径}`
  目标.search = ''
  // 只从该版本自己的缓存取, 缺文件绝不回落网络, 防止新旧文件混用
  let 命中 = await caches.match(目标.href, { cacheName: 登记.cacheName })
  if (命中 === undefined) {
    await 记录日志('error', `版本 ${版本} 的缓存缺少文件: ${文件路径}`)
    if (是导航 === true) return 跳转(恢复页地址())
    return new Response(`离线版本 ${版本} 缺少文件: ${文件路径}`, { status: 404 })
  }
  if (请求.destination === 'document' && (命中.headers.get('content-type') ?? '').includes('text/html') === true)
    return await 带健康脚本(命中)
  return 命中
}

async function 带健康脚本(响应: Response): Promise<Response> {
  let 原文 = await 响应.text()
  let 新文 = 注入健康脚本(原文, 恢复页地址())
  if (新文 === undefined) {
    await 记录日志('warn', '业务页面缺少 <head> 和 <html> 标签, 未注入健康提示脚本')
    return new Response(原文, { status: 响应.status, statusText: 响应.statusText, headers: 响应.headers })
  }
  let 头 = new Headers(响应.headers)
  头.delete('content-length')
  return new Response(新文, { status: 响应.status, statusText: 响应.statusText, headers: 头 })
}

async function 处理外壳文件(请求: Request, 地址: URL): Promise<Response> {
  let 命中 = await caches.match(`${地址.origin}${地址.pathname}`, { cacheName: 当前外壳缓存名() })
  if (命中 !== undefined) return 命中
  // 其他同源请求放行
  return await fetch(请求)
}
