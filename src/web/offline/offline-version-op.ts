import { 升级失败类型 } from '../../model/offline-version/offline-version'
import { 请求启动器 } from './offline-channel'
import { 升级消息, 升级消息模式, 升级锁名, 独占运行锁超时毫秒, 运行锁名 } from './offline-protocol'

// 版本操作 (升级, 回退, 删除, 导入, 清理) 共用的互斥与独占逻辑

export type 版本操作锁结果<T> = { 被占用: true } | { 被占用: false; 值: T }

/** 版本操作锁就是升级锁: 立即拿不到说明另一个版本操作正在进行. 任务期间持有, 页面关闭或崩溃时由浏览器释放 */
export async function 持有版本操作锁<T>(任务: () => Promise<T>): Promise<版本操作锁结果<T>> {
  if ('locks' in navigator === false) throw new Error('当前浏览器不支持 Web Locks API, 无法执行版本操作')
  return await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<版本操作锁结果<T>> => {
    if (锁 === null) return { 被占用: true }
    return { 被占用: false, 值: await 任务() }
  })
}

export let 版本操作被占用提示 = '另一个版本操作正在进行, 请等它完成后再试'

export function 广播升级消息(频道: BroadcastChannel, 消息: 升级消息): void {
  频道.postMessage(升级消息模式.parse(消息))
}

/** 独占运行锁超时: 还有页面没有退出. 重试通常能成功 (用户关掉其他标签页之后), 所以界面应提供 "重试" */
export class 独占运行锁超时错误 extends Error {}

/** 需要用户先关掉其他标签页再重试的失败 (界面据此显示 "重试" 按钮). 流程结果里带 被其他页面挡住 标记, 由 失败结果转错误 还原 */
export class 被其他页面挡住错误 extends Error {}

export function 失败结果转错误(结果: { 说明: string; 被其他页面挡住?: boolean }): Error {
  return 结果.被其他页面挡住 === true ? new 被其他页面挡住错误(结果.说明) : new Error(结果.说明)
}

export function 是被其他页面挡住(错误: unknown): boolean {
  return 错误 instanceof 独占运行锁超时错误 || 错误 instanceof 被其他页面挡住错误
}

function 页面标签(地址: string, 可见: boolean): string {
  // 外壳页面 (升级页, 恢复页, 维护台) 都在作用域根目录下, 相对于作用域显示更短
  let 作用域 = new URL('.', location.href).href
  let 位置: string
  try {
    let 解析 = new URL(地址)
    let 相对 = 解析.href.startsWith(作用域) ? 解析.pathname.slice(new URL(作用域).pathname.length) : 解析.pathname
    let 路径 = 相对.replace(/^v\/\d+\.\d+\.\d+\//u, '')
    位置 = `${路径 === '' ? '/' : 路径}${解析.hash}`
  } catch {
    位置 = 地址
  }
  return 可见 ? 位置 : `${位置}, 后台`
}

/**
 * 超时后统计还有几个页面持有运行锁 (共享), 并尽量说出它们停在哪. 数量来自 navigator.locks.query (最准确); 地址向启动器查询:
 * 锁信息里的 clientId 与启动器的窗口 id 在 Chromium 上并不对应, 所以不按 id 匹配, 而是让启动器探测每个业务窗口是否存活, 没有回复的就是没退出的页面.
 * 任何一步拿不到 (浏览器不支持, 启动器没响应) 都只是少一点信息; 一个页面都统计不到时返回 undefined, 调用方退回通用提示
 */
async function 统计未退出页面(): Promise<{ 数量: number; 页面们: string[] } | undefined> {
  let 数量: number
  try {
    let 状态 = await navigator.locks.query()
    数量 = (状态.held ?? []).filter((项) => 项.name === 运行锁名 && 项.mode === 'shared').length
  } catch (错误) {
    console.error('统计未退出页面失败: 无法读取锁状态', 错误)
    return undefined
  }
  if (数量 === 0) return undefined
  let 页面们: string[] = []
  let 启动器 = 'serviceWorker' in navigator ? navigator.serviceWorker.controller : null
  if (启动器 !== null) {
    try {
      let 响应 = await 请求启动器(启动器, { type: '列出无响应页面' }, 5000)
      if (响应.kind === '无响应页面') 页面们 = 响应.pages.map((页) => 页面标签(页.url, 页.visible))
    } catch (错误) {
      console.error('统计未退出页面失败: 无法向启动器查询页面地址', 错误)
    }
  }
  return { 数量, 页面们 }
}

async function 生成超时说明(): Promise<string> {
  let 统计 = await 统计未退出页面()
  if (统计 === undefined)
    return `${独占运行锁超时毫秒 / 1000} 秒内没能让所有页面退出 (可能有页面没有响应). 请关闭其他标签页后点 "重试". 当前版本和数据没有受到影响.`
  let 位置 =
    统计.页面们.length === 0 ? '' : ` (${统计.页面们.join('、')}${统计.页面们.length < 统计.数量 ? ' 等' : ''})`
  return `还有 ${统计.数量} 个本应用的页面开在其他标签页${位置}, 没有响应退出请求. 请关闭其他标签页后点 "重试". 当前版本和数据没有受到影响.`
}

/**
 * 让所有业务标签页退出并独占运行锁, 持有期间执行任务. 先排队再广播: 保证标签页释放后重新排队的共享请求排在本请求后面.
 * 超时没能拿到锁时抛出 独占运行锁超时错误 (说明里带还有几个页面没退出). 任务失败的取消广播由调用方负责 (见 广播操作取消)
 */
export async function 独占运行锁并执行<T>(频道: BroadcastChannel, 操作id: string, 任务: () => Promise<T>): Promise<T> {
  let 获得 = navigator.locks.request(
    运行锁名,
    { mode: 'exclusive', signal: AbortSignal.timeout(独占运行锁超时毫秒) },
    任务,
  )
  广播升级消息(频道, { type: '请退出', journalId: 操作id })
  try {
    return await 获得
  } catch (错误) {
    if (错误 instanceof DOMException && (错误.name === 'TimeoutError' || 错误.name === 'AbortError'))
      throw new 独占运行锁超时错误(await 生成超时说明())
    throw 错误
  }
}

/** 操作失败或取消: 通知各标签页解冻, 恢复正常使用 */
export function 广播操作取消(
  频道: BroadcastChannel,
  操作id: string,
  类型: 升级失败类型 | undefined,
  说明: string,
): void {
  广播升级消息(频道, {
    type: '升级取消',
    journalId: 操作id,
    ...(类型 === undefined ? {} : { kind: 类型 }),
    message: 说明,
  })
}

/**
 * 提交之后的收尾步骤 (清除登录令牌, 广播, 写日志等) 的统一包装. 提交事务一旦成功, 新状态就已经生效: 收尾失败只记日志,
 * 绝不能抛出到调用方的 "提交前失败" 分支里去回滚, 删除新槽或把整个操作报告为失败.
 * 返回失败说明 (成功时 undefined), 调用方可附在结果说明里; 令牌等收尾由下次启动时的令牌代数检查补上
 */
export async function 执行提交后收尾(名称: string, 步骤: () => void | Promise<void>): Promise<string | undefined> {
  try {
    await 步骤()
    return undefined
  } catch (错误) {
    let 说明 = `${名称}失败 (操作已提交, 不受影响): ${错误 instanceof Error ? 错误.message : String(错误)}`
    console.error(说明, 错误)
    return 说明
  }
}
