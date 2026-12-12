import { 版本号 } from '../../../model/offline-version/offline-version'
import { 升级频道名 } from '../offline-protocol'
import { 广播升级消息, 广播操作取消, 持有版本操作锁, 版本操作被占用提示, 独占运行锁并执行 } from '../offline-version-op'

// 维护台会话: 进入时拿版本操作锁并独占运行锁 (业务页面全部冻结), 退出时释放.
// 退出时若会话里有过写入, 通知各页面刷新 (它们的 Worker 要重新读取指针), 否则只通知解冻

export type 维护会话 = {
  id: string
  /** 结束会话并释放锁. 要求刷新为 true 时通知各页面刷新到指针所指的版本 */
  结束: (要求刷新: boolean, 当前版本: 版本号 | undefined) => Promise<void>
}

export function 开始维护会话(): Promise<维护会话> {
  return new Promise((resolve, reject) => {
    let 频道 = new BroadcastChannel(升级频道名)
    let 会话id = crypto.randomUUID()
    let 触发结束: () => void = () => undefined
    let 结束信号 = new Promise<void>((完成) => {
      触发结束 = 完成
    })
    let 整体 = 持有版本操作锁(
      (): Promise<void> =>
        独占运行锁并执行(频道, 会话id, async (): Promise<void> => {
          resolve({
            id: 会话id,
            结束: async (要求刷新, 当前版本): Promise<void> => {
              if (要求刷新 === true && 当前版本 !== undefined)
                广播升级消息(频道, { type: '版本已切换', version: 当前版本 })
              else 广播操作取消(频道, 会话id, undefined, '维护台已退出')
              触发结束()
              await 整体.then(
                () => undefined,
                () => undefined,
              )
            },
          })
          await 结束信号
        }),
    )
    整体.then((结果): void => {
      频道.close()
      if (结果.被占用 === true) reject(new Error(版本操作被占用提示))
    }).catch((错误: unknown): void => {
      // 没能独占 (有页面没响应) 或其他失败: 通知各页面解冻
      广播操作取消(频道, 会话id, undefined, 错误 instanceof Error ? 错误.message : String(错误))
      频道.close()
      reject(错误)
    })
  })
}
