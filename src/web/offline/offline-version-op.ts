import { 升级失败类型 } from '../../model/offline-version/offline-version'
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

export class 独占运行锁超时错误 extends Error {}

/**
 * 让所有业务标签页退出并独占运行锁, 持有期间执行任务. 先排队再广播: 保证标签页释放后重新排队的共享请求排在本请求后面.
 * 超时没能拿到锁时抛出 独占运行锁超时错误. 任务失败的取消广播由调用方负责 (见 广播操作取消)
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
      throw new 独占运行锁超时错误(`${独占运行锁超时毫秒 / 1000} 秒内没能让所有页面退出 (可能有页面没有响应)`)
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
