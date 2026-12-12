import { 项目标识 } from '../../../app/meta-info'
import { 登录令牌存储键 } from '../../global/manager/api-token-key'
import { 提交回退, 检查回退前置 } from '../offline-manage'
import { 升级频道名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'
import { 广播升级消息, 广播操作取消, 持有版本操作锁, 版本操作被占用提示, 独占运行锁并执行 } from '../offline-version-op'

// 回退 (也用于 "导入后切换"): 抢版本操作锁 -> 检查 -> 广播请退出并独占运行锁 -> 一个事务切换指针 -> 广播版本已切换.
// 不复制数据: 当前槽原样保留, 仍绑定当前版本, 以后可以再切回来

export type 回退结果 =
  { 结果: '成功' } | { 结果: '被占用'; 说明: string } | { 结果: '拒绝'; 说明: string } | { 结果: '失败'; 说明: string }

async function 写日志(存储: 离线存储, level: 'info' | 'error', message: string): Promise<void> {
  try {
    await 存储.追加运行日志({ at: Date.now(), level, source: '维护', message })
  } catch (错误) {
    console.error('写入运行日志失败', 错误, message)
  }
}

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

export async function 运行回退(槽id: string): Promise<回退结果> {
  let 存储 = new 离线存储(项目标识)
  let 频道 = new BroadcastChannel(升级频道名)
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<回退结果> => {
      let 前置: Awaited<ReturnType<typeof 检查回退前置>>
      try {
        前置 = await 检查回退前置(存储, 槽id)
      } catch (错误) {
        return { 结果: '拒绝', 说明: 取说明(错误) }
      }
      let 操作id = crypto.randomUUID()
      try {
        await 独占运行锁并执行(频道, 操作id, async (): Promise<void> => {
          await 提交回退(存储, 前置.槽, 前置.指针)
          // 立即清除本机登录令牌, 然后才通知各页面刷新; 标记用于本页清除失败 (例如断电) 时由下次启动补上
          localStorage.removeItem(登录令牌存储键)
          广播升级消息(频道, { type: '版本已切换', version: 前置.槽.version })
        })
        await 写日志(存储, 'info', `回退成功: ${前置.指针.version} -> ${前置.槽.version} (数据库槽 ${前置.槽.id})`)
        return { 结果: '成功' }
      } catch (错误) {
        广播操作取消(频道, 操作id, undefined, 取说明(错误))
        await 写日志(存储, 'error', `回退失败: ${取说明(错误)}`)
        return { 结果: '失败', 说明: 取说明(错误) }
      }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    频道.close()
    存储.关闭()
  }
}
