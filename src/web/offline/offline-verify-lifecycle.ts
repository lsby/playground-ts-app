import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 校验释放锁名 } from './offline-protocol'

export let 校验生命周期频道名 = (日志id: string): string => `${项目标识}-offline-verify-lifecycle-${日志id}`
export let 校验生命周期消息模式 = z.discriminatedUnion('type', [
  z.object({ type: z.literal('关闭校验'), journalId: z.string().min(1) }).strict(),
  z.object({ type: z.literal('校验已关闭'), journalId: z.string().min(1) }).strict(),
  z.object({ type: z.literal('校验关闭失败'), journalId: z.string().min(1), message: z.string() }).strict(),
])
export type 校验生命周期消息 = z.infer<typeof 校验生命周期消息模式>

function 获得锁管理器(): LockManager {
  if (typeof navigator === 'undefined' || 'locks' in navigator === false)
    throw new Error('当前环境不支持 Web Locks API, 无法安全管理升级校验资源')
  return navigator.locks
}

/** 只有共享锁的回调已经执行后才返回; 释放会等待浏览器确认锁请求已经结束。 */
export async function 持有校验资源锁(日志id: string): Promise<{ 释放: () => Promise<void> }> {
  let 锁管理器 = 获得锁管理器()
  let 释放: () => void = (): void => {}
  let 保持 = new Promise<void>((resolve): void => {
    释放 = resolve
  })
  let 确认持有: () => void = (): void => {}
  let 拒绝持有: (错误: unknown) => void = (): void => {}
  let 已持有 = new Promise<void>((resolve, reject): void => {
    确认持有 = resolve
    拒绝持有 = reject
  })
  let 请求 = 锁管理器.request(校验释放锁名(日志id), { mode: 'shared' }, async (): Promise<void> => {
    确认持有()
    await 保持
  })
  void 请求.catch(拒绝持有)
  await 已持有
  return {
    释放: async (): Promise<void> => {
      释放()
      await 请求
    },
  }
}

/** 超时只取消排队中的请求; 已取得锁的任务会完整执行。 */
export async function 使用校验资源独占锁<T>(
  日志id: string,
  任务: () => Promise<T>,
  超时毫秒: number = 5000,
): Promise<T> {
  let 锁管理器 = 获得锁管理器()
  let 控制器 = new AbortController()
  let 定时器 = setTimeout((): void => {
    控制器.abort(new Error('等待升级校验资源释放超时'))
  }, 超时毫秒)
  try {
    return await 锁管理器.request(
      校验释放锁名(日志id),
      { mode: 'exclusive', signal: 控制器.signal },
      async (): Promise<T> => {
        clearTimeout(定时器)
        return await 任务()
      },
    )
  } finally {
    clearTimeout(定时器)
  }
}

export async function 等待校验资源释放(日志id: string, 超时毫秒: number = 5000): Promise<void> {
  await 使用校验资源独占锁(日志id, async (): Promise<void> => {}, 超时毫秒)
}
