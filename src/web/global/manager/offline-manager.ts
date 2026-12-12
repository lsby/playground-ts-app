import { 项目标识 } from '../../../app/meta-info'
import {
  比较版本号,
  版本列表文件名,
  版本列表模式,
  版本列表签名文件名,
  版本号,
} from '../../../model/offline-version/offline-version'
import { 请求启动器 } from '../../offline/offline-channel'
import { 读取签名公钥列表 } from '../../offline/offline-config'
import { 拉取已签名JSON } from '../../offline/offline-crypto'
import { 启动成功事件名 } from '../../offline/offline-protocol'
import { 离线存储 } from '../../offline/offline-store'

export type 离线状态 =
  | { 启用: false }
  | { 启用: true; 已安装: false; 已登记版本: 版本号[] }
  | { 启用: true; 已安装: true; 当前版本: 版本号; 已登记版本: 版本号[] }

export type 更新检查结果 =
  { 有新版本: false; 最新版本: 版本号 } | { 有新版本: true; 最新版本: 版本号; 本地最高版本: 版本号 }

export type 存储占用 = { 已用字节: number; 配额字节: number; 已持久化: boolean }

let 存储 = new 离线存储(项目标识)
let 已报告启动成功 = false

/** 页面是否被启动器控制. 普通 Web 与开发模式下恒为 false */
function 获得启动器(): ServiceWorker | undefined {
  if ('serviceWorker' in navigator === false) return undefined
  return navigator.serviceWorker.controller ?? undefined
}

async function 读取已登记版本(): Promise<版本号[]> {
  let 列表 = (await 存储.读全部版本登记()).map((登记) => 登记.version)
  return 列表.sort(比较版本号)
}

export let 离线管理器 = {
  async 查询状态(): Promise<离线状态> {
    if (获得启动器() === undefined) return { 启用: false }
    let [指针, 已登记版本] = await Promise.all([存储.读当前指针(), 读取已登记版本()])
    if (指针 === undefined) return { 启用: true, 已安装: false, 已登记版本 }
    return { 启用: true, 已安装: true, 当前版本: 指针.version, 已登记版本 }
  },

  /** 业务版本启动成功后调用. 未被启动器控制时不做任何事 */
  async 报告启动成功(): Promise<void> {
    let 启动器 = 获得启动器()
    if (启动器 === undefined || 已报告启动成功 === true) return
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
    if (获得启动器() === undefined) return undefined
    let 根 = (await navigator.serviceWorker.ready).scope
    let 版本列表 = await 拉取已签名JSON(
      `${根}${版本列表文件名}`,
      `${根}${版本列表签名文件名}`,
      读取签名公钥列表(),
      版本列表模式,
    )
    let 已登记版本 = await 读取已登记版本()
    let 最高 = 已登记版本[已登记版本.length - 1]
    // 防降级: 只有严格大于本地已安装最高版本才算新版本
    if (最高 !== undefined && 比较版本号(版本列表.latest, 最高) > 0)
      return { 有新版本: true, 最新版本: 版本列表.latest, 本地最高版本: 最高 }
    return { 有新版本: false, 最新版本: 版本列表.latest }
  },

  async 查询存储占用(): Promise<存储占用 | undefined> {
    if (获得启动器() === undefined) return undefined
    let 估算 = await navigator.storage.estimate()
    if (估算.usage === undefined || 估算.quota === undefined) throw new Error('浏览器无法估算存储占用')
    return { 已用字节: 估算.usage, 配额字节: 估算.quota, 已持久化: await navigator.storage.persisted() }
  },

  /** 申请持久存储, 返回是否已授予. 未启用离线时返回 false */
  async 申请持久存储(): Promise<boolean> {
    if (获得启动器() === undefined) return false
    return await navigator.storage.persist()
  },
}
