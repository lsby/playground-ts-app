import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 登录并进入首页, 进入当前版本, 重设管理员密码, 首次安装并进入应用 } from './offline-test-app'
import { 创建临时目录, 复制目录, 持久浏览器 } from './offline-test-browser'
import { 崩溃钩子服务, type 钩子事件 } from './offline-test-hook'
import {
  初始化脚本源码,
  发起升级,
  在页面求值,
  基础初始化脚本源码,
  尝试读取框架库,
  筛选版本缓存,
  解析地址中的版本,
  读取框架库,
  type 框架库快照,
} from './offline-test-page'
import type { 静态站点服务 } from './offline-test-server'

// 真实崩溃测试的公共部分: 种子数据 (已安装 1.0.0 / 已升级到 1.1.0 的浏览器目录), 在精确时刻杀掉浏览器并读取崩溃现场, 重启和核对

export let 种子密码 = 'OldPass26!'
let 槽库文件模式 = /^[0-9a-f]{14}-slot-[0-9a-f]{32}\.db$/u

export type 现场 = { 库: 框架库快照; 槽库们: string[] }

export type 现场摘要 = {
  指针版本: string | null
  指针槽原因: string | null
  版本们: string[]
  日志阶段: string | null
  日志已有暂存槽: boolean
  // 版本登记里承认的缓存名 (原样, 不做归一化), 用来核对崩溃前后登记指向的缓存没变
  登记缓存名们: string[]
  // 版本登记里承认的缓存实际不存在的 (登记指向缓存缺失)
  登记缓存缺失: string[]
  槽们: string[]
  // 数据库文件 (IndexedDB 库 slot-*.db) 里没有任何槽记录引用的
  孤立槽库数: number
  // 版本缓存 (<项目标识>-app-<版本>) 里版本登记没有的, 加上安装包临时缓存
  未登记缓存: string[]
}

export function 摘要现场(现场值: 现场): 现场摘要 {
  let { 库 } = 现场值
  let 已引用 = new Set(库.槽们.map((槽): string => (槽.fileName.endsWith('.db') ? 槽.fileName : `${槽.fileName}.db`)))
  let 日志 = 库.升级日志
  let 已登记缓存 = new Set(库.登记缓存们.map((项): string | null => 项.cacheName))
  return {
    指针版本: 库.指针?.version ?? null,
    指针槽原因: 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)?.reason ?? null,
    版本们: [...库.版本们].sort(),
    日志阶段: 日志?.stage ?? null,
    日志已有暂存槽: 日志 !== null && 日志['stagingSlot'] !== null && 日志['stagingSlot'] !== undefined,
    登记缓存名们: 库.登记缓存们.map((项): string => `${项.version}=${项.cacheName}`).sort(),
    登记缓存缺失: 库.登记缓存们
      .filter((项): boolean => 项.cacheName === null || 库.缓存名们.includes(项.cacheName) === false)
      .map((项): string => 项.version)
      .sort(),
    槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
    孤立槽库数: 现场值.槽库们.filter((名): boolean => 已引用.has(名) === false).length,
    // 版本缓存 (<项目标识>-app-<版本>-<生成id>) 里没有版本登记引用的, 加上安装包临时缓存; 生成 id 归一化成 *, 便于写预期
    未登记缓存: 库.缓存名们
      .filter((名): boolean => {
        if (名.startsWith(`${项目标识}-pkgtmp-`)) return true
        return 筛选版本缓存([名]).length === 1 && 已登记缓存.has(名) === false
      })
      .map((名): string => 名.replace(/-[0-9a-f]{32}$/u, '-*'))
      .sort(),
  }
}

export async function 读取现场(浏览器: 持久浏览器): Promise<现场> {
  let 库 = await 读取框架库(浏览器.引擎)
  let 槽库们 = await 在页面求值(
    浏览器.引擎,
    `async () => (await indexedDB.databases()).map((库) => 库.name ?? '').filter((名) => /^[0-9a-f]{14}-slot-[0-9a-f]{32}\\.db$/.test(名))`,
    z.array(z.string()),
  )
  return { 库, 槽库们: 槽库们.filter((名): boolean => 槽库文件模式.test(名)).sort() }
}

/** 创建浏览器对象并注入测试脚本 (confirm/prompt 接管, 下载捕获) 和崩溃钩子, 然后启动 */
export async function 启动浏览器(
  用户数据目录: string,
  说明: string,
  选项: { 阻止SW?: boolean; 带钩子?: boolean; 精简脚本?: boolean } = {},
): Promise<持久浏览器> {
  let 浏览器 = new 持久浏览器(用户数据目录, 说明, 选项.阻止SW === true ? { 阻止SW: true } : {})
  await 浏览器.添加初始化脚本源码(选项.精简脚本 === true ? 基础初始化脚本源码 : 初始化脚本源码)
  if (选项.带钩子 !== false) await 浏览器.添加初始化脚本源码((await 崩溃钩子服务.获得()).钩子脚本())
  await 浏览器.启动()
  return 浏览器
}

/** 用阻止 Service Worker 的浏览器读出崩溃后原样留下的存储 (不会触发任何恢复) */
export async function 读取崩溃现场(用户数据目录: string, 服务: 静态站点服务, 说明: string): Promise<现场> {
  let 浏览器 = await 启动浏览器(用户数据目录, `${说明} (读现场)`, { 阻止SW: true, 带钩子: false })
  try {
    // 站点作用域之外的同源地址: 不经过启动器 (也不会唤醒它), 但同源, 能读到本源的 IndexedDB 和缓存
    await 浏览器.引擎.导航(`${服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
    return await 读取现场(浏览器)
  } finally {
    await 浏览器.关闭()
  }
}

export type 种子们 = { 一点零: string; 一点一: string }

/** 做两份种子: 已安装 1.0.0 并设了密码; 以及在它基础上升级到 1.1.0. 都是正常关闭后的干净目录 */
export async function 准备种子们(参数: {
  服务: 静态站点服务
  站点: { 一点零: string; 一点一: string }
}): Promise<种子们> {
  let { 服务, 站点 } = 参数
  let 根 = 服务.根地址()
  服务.切换站点(站点.一点零)
  let 一点零 = 创建临时目录('seed-1.0.0')
  let 浏览器 = await 启动浏览器(一点零, '种子 1.0.0')
  try {
    await 首次安装并进入应用(浏览器.引擎, 根)
    await 重设管理员密码(浏览器.引擎, 种子密码)
    await 登录并进入首页(浏览器.引擎, 根, 种子密码)
  } finally {
    await 浏览器.关闭()
  }
  let 一点一 = 创建临时目录('seed-1.1.0')
  await 复制目录(一点零, 一点一)
  服务.切换站点(站点.一点一)
  let 升级后 = await 启动浏览器(一点一, '种子 1.1.0')
  try {
    await 进入当前版本(升级后.引擎, 根, '1.0.0')
    await 登录并进入首页(升级后.引擎, 根, 种子密码)
    await 发起升级(升级后.引擎, 根, '1.1.0', false)
    await 等待升级完成(升级后, '1.1.0')
    // 升级清除了登录令牌; 登录后正常关闭, 让令牌落盘 (崩溃场景里不再现登录)
    await 登录并进入首页(升级后.引擎, 根, 种子密码)
  } finally {
    await 升级后.关闭()
  }
  服务.切换站点(站点.一点零)
  return { 一点零, 一点一 }
}

export async function 等待升级完成(浏览器: 持久浏览器, 目标版本: string): Promise<void> {
  await 浏览器.引擎.断言
    .poll(
      async (): Promise<string | undefined> => {
        let 版本 = 解析地址中的版本(浏览器.引擎.获得地址())
        if (版本 !== 目标版本) return undefined
        return (await 尝试读取框架库(浏览器.引擎))?.指针?.version
      },
      { timeout: 120_000, message: `升级没有完成到 ${目标版本}`, intervals: [300] },
    )
    .toBe(目标版本)
}

export type 崩溃参数 = {
  名称: string
  用户数据目录: string
  服务: 静态站点服务
  /** 崩溃时刻: 钩子事件名匹配 (线程被卡在发出该事件的地方) */
  事件?: RegExp
  /** 崩溃时刻: 服务器上某个请求到达 (请求被挂起不响应) */
  请求?: (路径: string) => boolean
  /** 启动浏览器之后, 触发之前: 进入应用并登录等 */
  准备: (浏览器: 持久浏览器) => Promise<void>
  /** 触发动作 (例如发起升级). 浏览器被杀后它抛出的错误会被忽略 */
  触发: (浏览器: 持久浏览器) => Promise<void>
  超时毫秒?: number
}

export type 崩溃结果 = { 事件序列: string[]; 命中: string; 来源: string; 现场: 现场; 被杀进程数: number }

/**
 * 在精确时刻杀掉浏览器 (SIGKILL), 随后用阻止 Service Worker 的浏览器读出现场. 返回时没有任何浏览器在运行.
 * 不靠固定时间: 事件或请求一到达就杀
 */
export async function 崩溃并读取现场(参数: 崩溃参数): Promise<崩溃结果> {
  let 钩子 = await 崩溃钩子服务.获得()
  钩子.重置()
  let 浏览器 = await 启动浏览器(参数.用户数据目录, 参数.名称)
  let 命中名称: string
  let 来源 = ''
  let 被杀进程数 = 0
  try {
    await 参数.准备(浏览器)
    钩子.重置()
    let 到达: Promise<{ 名称: string; 来源: string }>
    let 放行请求: (() => void) | undefined
    if (参数.事件 !== undefined) {
      到达 = 钩子.布防并等待(参数.事件).到达.then((事件: 钩子事件) => ({ 名称: 事件.名称, 来源: 事件.来源 }))
    } else if (参数.请求 !== undefined) {
      let 挂起 = 参数.服务.挂起请求(参数.请求)
      放行请求 = 挂起.放行
      到达 = 挂起.已到达.then(() => ({ 名称: '请求被挂起', 来源: 'server' }))
    } else {
      throw new Error('崩溃场景必须指定事件或请求')
    }
    // 触发任务可能因为浏览器被杀而永远不返回, 不等它
    let 触发任务 = 参数.触发(浏览器).catch((): void => undefined)
    let 超时 = 参数.超时毫秒 ?? 120_000
    let 定时器: NodeJS.Timeout | undefined
    let 命中 = await Promise.race([
      到达,
      new Promise<never>((_完成, 失败): void => {
        定时器 = setTimeout((): void => 失败(new Error(`${参数.名称}: ${超时 / 1000} 秒内没有到达崩溃时刻`)), 超时)
      }),
    ]).finally((): void => clearTimeout(定时器))
    命中名称 = 命中.名称
    来源 = 命中.来源
    被杀进程数 = (await 浏览器.崩溃()).被杀进程数
    await Promise.race([触发任务, new Promise<void>((完成): void => void setTimeout(完成, 3000))])
    放行请求?.()
  } catch (错误) {
    await 浏览器.关闭().catch((): void => undefined)
    throw 错误
  }
  let 事件序列 = 钩子.事件们.map((事件): string => `${事件.来源} ${事件.名称}`)
  钩子.重置()
  let 现场值 = await 读取崩溃现场(参数.用户数据目录, 参数.服务, 参数.名称)
  return { 事件序列, 命中: 命中名称, 来源, 现场: 现场值, 被杀进程数 }
}
