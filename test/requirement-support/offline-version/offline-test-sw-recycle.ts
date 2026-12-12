import type { CDPSession, Page } from '@playwright/test'
import { z } from 'zod'
import { 升级锁名 } from '../../../src/web/offline/offline-protocol'
import { 登录并进入首页, 进入当前版本 } from './offline-test-app'
import { 创建临时目录, 创建页面引擎, 复制目录 } from './offline-test-browser'
import { 启动浏览器, 摘要现场, 种子密码, 等待升级完成, 读取现场, type 现场摘要 } from './offline-test-crash'
import { 崩溃钩子服务 } from './offline-test-hook'
import { 发起升级, 在页面求值, 读取框架库, 读取页面状态 } from './offline-test-page'
import type { 静态站点服务 } from './offline-test-server'

// Service Worker (启动器) 被浏览器回收的场景: 升级进行中用 CDP 的 ServiceWorker.stopAllWorkers 强制停掉它, 再唤醒.
// - 升级页仍活着: 唤醒后的恢复逻辑拿不到升级锁, 不能误删进行中的升级, 升级照常完成.
// - 升级页已经关闭: 唤醒后拿得到升级锁, 清理半成品.
// 唤醒方式: 在作用域之外的同源页面里直接给启动器发消息 (不经过 fetch), 再发一条同样排在启动器串行队列里的请求当作屏障,
// 屏障返回就说明唤醒时排队的恢复任务已经执行完, 之后读到的存储状态是恢复之后的 (不靠固定时间)

export type 回收场景结果 = {
  停止后全部已停止: boolean
  停止时升级锁被持有: boolean
  唤醒后启动器重新运行: boolean
  暂停时现场: 现场摘要
  唤醒后现场: 现场摘要
  升级日志阶段变化: string[]
  运行日志们: string[]
  最终现场: 现场摘要
  最终版本: string | null
}

class 启动器监视 {
  public 历史: string[] = []
  private 状态表 = new Map<string, string>()

  public constructor(private readonly cdp: CDPSession) {}

  public async 开始(): Promise<void> {
    this.cdp.on('ServiceWorker.workerVersionUpdated', (事件): void => {
      for (let 版本 of 事件.versions) {
        this.状态表.set(版本.versionId, 版本.runningStatus)
        this.历史.push(`${版本.versionId}:${版本.runningStatus}`)
      }
    })
    await this.cdp.send('ServiceWorker.enable')
  }

  public 正在运行数(): number {
    return [...this.状态表.values()].filter((状态): boolean => 状态 === 'running' || 状态 === 'starting').length
  }

  public async 强制停止并等待(): Promise<boolean> {
    await this.cdp.send('ServiceWorker.stopAllWorkers')
    let 截止 = Date.now() + 15_000
    while (Date.now() < 截止) {
      if (this.正在运行数() === 0 && this.状态表.size > 0) return true
      await new Promise<void>((完成): void => void setTimeout(完成, 100))
    }
    return false
  }
}

let 探针地址 = (服务: 静态站点服务): string => `${服务.源()}/probe`

/** 在探针页 (作用域外, 不经启动器) 里读取升级锁是否被持有 */
async function 升级锁被持有(探针: Page): Promise<boolean> {
  return z
    .boolean()
    .parse(
      await 探针.evaluate(
        `navigator.locks.query().then((状态) => (状态.held || []).some((项) => 项.name === ${JSON.stringify(升级锁名)}))`,
      ),
    )
}

/** 给启动器发消息把它唤醒, 并用一个排在恢复任务后面的请求当屏障 */
async function 唤醒启动器并等待恢复完成(探针: Page, 服务: 静态站点服务): Promise<void> {
  // 页面里的脚本用字符串书写 (tsx 的 keepNames 会给具名局部函数插入 __name, 浏览器里找不到它)
  let 结果: unknown = await 探针.evaluate(`(async () => {
    let 注册 = await navigator.serviceWorker.getRegistration(${JSON.stringify(服务.根地址())})
    let 启动器 = 注册 === undefined ? null : 注册.active
    if (启动器 === null) return ['没有激活的启动器']
    let 请求 = (消息) => new Promise((完成) => {
      let 通道 = new MessageChannel()
      通道.port1.onmessage = (事件) => 完成(事件.data)
      启动器.postMessage(消息, [通道.port2])
    })
    // 第一条唤醒启动器并让它排入恢复任务; 第二条经过同一个串行队列, 它返回时恢复任务已经结束.
    // 日志 id 是假的, 第二条一定返回失败 (升级日志不存在或 id 不符), 不会改动任何数据
    let 第一条 = await 请求({ type: '查询状态' })
    let 第二条 = await 请求({ type: '升级下载', journalId: 'recycle-probe' })
    return [String(第一条.kind), String(第二条.kind)]
  })()`)
  let 回应 = z.array(z.string()).parse(结果)
  if (回应[0] !== '状态' || 回应[1] !== '失败') throw new Error(`唤醒启动器没有得到预期回应: ${JSON.stringify(回应)}`)
}

async function 用探针页取摘要(页面: Page): Promise<现场摘要> {
  let 引擎 = 创建页面引擎(页面)
  let 库 = await 读取框架库(引擎)
  let 槽库们 = await 在页面求值(
    引擎,
    `async () => (await indexedDB.databases()).map((库) => 库.name ?? '').filter((名) => /^[0-9a-f]{14}-slot-[0-9a-f]{32}\\.db$/.test(名))`,
    z.array(z.string()),
  )
  return 摘要现场({ 库, 槽库们: [...槽库们].sort() })
}

async function 取运行日志们(页面: Page): Promise<string[]> {
  return (await 读取框架库(创建页面引擎(页面))).运行日志们.map((日志): string => `${日志.source}: ${日志.message}`)
}

export type 回收环境 = { 服务: 静态站点服务; 站点们: { 一点零: string; 一点一: string }; 种子一点零: string }

/** 升级进行中停掉启动器, 升级页还活着: 唤醒后不得误清理, 升级照常完成 */
export async function 运行回收且升级页存活(环境: 回收环境): Promise<回收场景结果> {
  let { 服务 } = 环境
  let 目录 = 创建临时目录('sw-recycle-alive')
  await 复制目录(环境.种子一点零, 目录)
  服务.切换站点(环境.站点们.一点零)
  let 钩子 = await 崩溃钩子服务.获得()
  钩子.重置()
  let 浏览器 = await 启动浏览器(目录, 'SW 回收 (升级页存活)')
  try {
    await 进入当前版本(浏览器.引擎, 服务.根地址(), '1.0.0')
    let 监视 = new 启动器监视(await 浏览器.新开CDP会话())
    await 监视.开始()
    let 暂停 = 钩子.布防暂停(/^落盘:日志:已备份$/u)
    服务.切换站点(环境.站点们.一点一)
    await 发起升级(浏览器.引擎, 服务.根地址(), '1.1.0', false)
    await 暂停.到达
    let 已停止 = await 监视.强制停止并等待()
    let { 页面: 探针 } = await 浏览器.新开页面()
    await 探针.goto(探针地址(服务), { waitUntil: 'domcontentloaded' })
    let 锁被持有 = await 升级锁被持有(探针)
    let 暂停时 = await 用探针页取摘要(探针)
    let 重新运行前 = 监视.历史.length
    await 唤醒启动器并等待恢复完成(探针, 服务)
    let 唤醒后 = await 用探针页取摘要(探针)
    let 重新运行 = 监视.历史.slice(重新运行前).some((项): boolean => 项.endsWith(':running'))
    暂停.继续()
    await 等待升级完成(浏览器, '1.1.0')
    await 登录并进入首页(浏览器.引擎, 服务.根地址(), 种子密码)
    let 最终 = 摘要现场(await 读取现场(浏览器))
    let 日志们 = await 取运行日志们(探针)
    await 探针.close()
    return {
      停止后全部已停止: 已停止,
      停止时升级锁被持有: 锁被持有,
      唤醒后启动器重新运行: 重新运行,
      暂停时现场: 暂停时,
      唤醒后现场: 唤醒后,
      升级日志阶段变化: 钩子.事件们
        .filter((事件): boolean => 事件.名称.startsWith('落盘:日志:'))
        .map((事件): string => 事件.名称),
      运行日志们: 日志们,
      最终现场: 最终,
      最终版本: (await 读取页面状态(浏览器.引擎)).地址,
    }
  } finally {
    钩子.重置()
    await 浏览器.关闭()
  }
}

/** 升级进行中停掉启动器并关闭升级页: 唤醒后拿得到升级锁, 清理半成品, 之后能正常使用 */
export async function 运行回收且升级页已关闭(环境: 回收环境): Promise<回收场景结果> {
  let { 服务 } = 环境
  let 目录 = 创建临时目录('sw-recycle-closed')
  await 复制目录(环境.种子一点零, 目录)
  服务.切换站点(环境.站点们.一点零)
  let 钩子 = await 崩溃钩子服务.获得()
  钩子.重置()
  let 浏览器 = await 启动浏览器(目录, 'SW 回收 (升级页关闭)')
  try {
    await 进入当前版本(浏览器.引擎, 服务.根地址(), '1.0.0')
    // 监视挂在探针页上: 升级页被关闭后它仍然活着
    let { 页面: 探针 } = await 浏览器.新开页面()
    let 监视 = new 启动器监视(await 浏览器.新开CDP会话(探针))
    await 监视.开始()
    let 暂停 = 钩子.布防暂停(/^落盘:日志:已备份$/u)
    服务.切换站点(环境.站点们.一点一)
    await 发起升级(浏览器.引擎, 服务.根地址(), '1.1.0', false)
    await 暂停.到达
    let 已停止 = await 监视.强制停止并等待()
    // 关闭升级页 (连同它的 iframe 和 Worker): 运行锁, 升级锁随页面消失
    await 浏览器.页面().close({ runBeforeUnload: false })
    钩子.重置()
    await 探针.goto(探针地址(服务), { waitUntil: 'domcontentloaded' })
    let 锁被持有 = await 升级锁被持有(探针)
    let 暂停时 = await 用探针页取摘要(探针)
    let 重新运行前 = 监视.历史.length
    await 唤醒启动器并等待恢复完成(探针, 服务)
    let 唤醒后 = await 用探针页取摘要(探针)
    let 重新运行 = 监视.历史.slice(重新运行前).some((项): boolean => 项.endsWith(':running'))
    let 日志们 = await 取运行日志们(探针)
    // 之后正常使用: 在探针页同一个标签里进入应用
    let 引擎 = 创建页面引擎(探针)
    await 进入当前版本(引擎, 服务.根地址(), '1.0.0')
    await 登录并进入首页(引擎, 服务.根地址(), 种子密码)
    let 最终 = 摘要现场({
      库: await 读取框架库(引擎),
      槽库们: (
        await 在页面求值(
          引擎,
          `async () => (await indexedDB.databases()).map((库) => 库.name ?? '').filter((名) => /^[0-9a-f]{14}-slot-[0-9a-f]{32}\\.db$/.test(名))`,
          z.array(z.string()),
        )
      ).sort(),
    })
    return {
      停止后全部已停止: 已停止,
      停止时升级锁被持有: 锁被持有,
      唤醒后启动器重新运行: 重新运行,
      暂停时现场: 暂停时,
      唤醒后现场: 唤醒后,
      升级日志阶段变化: [],
      运行日志们: 日志们,
      最终现场: 最终,
      最终版本: 引擎.获得地址(),
    }
  } finally {
    钩子.重置()
    await 浏览器.关闭()
  }
}
