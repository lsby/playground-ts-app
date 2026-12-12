import { 项目标识 } from '../../../app/meta-info'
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
  升级意图存储键,
  升级成功日志前缀,
  升级未完成日志,
  升级消息模式,
  升级页文件名,
  升级频道名,
  启动成功事件名,
} from '../../offline/offline-protocol'
import { 启动运行锁协调, 读取校验日志id } from '../../offline/offline-run-lock'
import { 离线存储 } from '../../offline/offline-store'

export type { 离线事件表 } from '../../offline/offline-events'

export type 离线状态 =
  | { 启用: false }
  | { 启用: true; 已安装: false; 已登记版本: 版本号[] }
  | { 启用: true; 已安装: true; 当前版本: 版本号; 已登记版本: 版本号[] }

export type 更新检查结果 =
  { 有新版本: false; 最新版本: 版本号 } | { 有新版本: true; 最新版本: 版本号; 本地最高版本: 版本号 }

export type 上次升级失败 = { 时间: number; 类型: 升级失败类型; 说明: string }

export type 存储占用 = { 已用字节: number; 配额字节: number; 已持久化: boolean }

let 存储 = new 离线存储(项目标识)
let 已报告启动成功 = false
let 运行锁协调已启动 = false

/** 页面是否被启动器控制. 普通 Web 与开发模式下恒为 false */
function 获得启动器(): ServiceWorker | undefined {
  if ('serviceWorker' in navigator === false) return undefined
  return navigator.serviceWorker.controller ?? undefined
}

/** 被启动器控制且不是校验模式的页面, 全程以 shared 持有运行锁, 供升级时独占 */
function 确保运行锁协调(): void {
  if (运行锁协调已启动 === true || 获得启动器() === undefined) return
  运行锁协调已启动 = true
  启动运行锁协调()
}

async function 读取已登记版本(): Promise<版本号[]> {
  let 列表 = (await 存储.读全部版本登记()).map((登记) => 登记.version)
  return 列表.sort(比较版本号)
}

export let 离线管理器 = {
  /** 监听离线事件 (版本已切换, 升级阶段变化, 升级已取消), 返回取消监听的函数 */
  监听: 监听离线事件,

  async 查询状态(): Promise<离线状态> {
    if (获得启动器() === undefined) return { 启用: false }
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
    let 指针 = await 存储.读当前指针()
    // 防降级: 必须高于当前使用的版本, 且不低于本地已登记的最高版本.
    // 升级失败后可能留着已下载的新版本, 所以不能只和最高版本比较, 否则永远不会再提示升级
    if (最高 !== undefined && 指针 !== undefined && 检查可升级(版本列表.latest, 指针.version, 已登记版本) === undefined)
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

  /**
   * 发起升级: 跳转到框架自带的升级页, 由它完成下载, 独占, 复制数据库, 迁移, 校验和提交, 全程不依赖业务版本.
   * 空数据库为 true 时新版本用空数据库启动, 旧版本和旧数据原样保留 (用于数据与新版本不兼容的情况).
   * 业务应先让用户确认. 没有新版本时抛出错误
   */
  async 升级(选项: { 空数据库: boolean }): Promise<void> {
    let 检查结果 = await 离线管理器.检查更新()
    if (检查结果 === undefined) throw new Error('当前页面未被离线启动器控制, 无法升级')
    if (检查结果.有新版本 === false) throw new Error('没有可升级的新版本')
    let 作用域 = (await navigator.serviceWorker.ready).scope
    // 升级页只接受这里写入的一次性意图, 别人构造的链接不能直接触发升级
    sessionStorage.setItem(
      升级意图存储键,
      JSON.stringify({ to: 检查结果.最新版本, empty: 选项.空数据库, at: Date.now() }),
    )
    let 地址 = new URL(升级页文件名, 作用域)
    地址.searchParams.set('to', 检查结果.最新版本)
    地址.searchParams.set('empty', 选项.空数据库 ? '1' : '0')
    location.assign(地址)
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
