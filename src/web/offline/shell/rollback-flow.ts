import { 项目标识 } from '../../../app/meta-info'
import { 清除本机登录令牌存储 } from '../../global/manager/api-token-key'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 提交回退, 检查回退前置 } from '../offline-manage'
import { 升级频道名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'
import {
  广播升级消息,
  广播操作取消,
  执行提交后收尾,
  持有版本操作锁,
  版本操作被占用提示,
  独占运行锁并执行,
  独占运行锁超时错误,
} from '../offline-version-op'

// 回退 (也用于 "导入后切换"): 抢版本操作锁 -> 检查 -> 广播请退出并独占运行锁 -> 一个事务切换指针 -> 广播版本已切换.
// 不复制数据: 当前槽原样保留, 仍绑定当前版本, 以后可以再切回来

export type 回退结果 =
  | { 结果: '成功' }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '拒绝'; 说明: string }
  | { 结果: '失败'; 说明: string; 被其他页面挡住?: true }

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
      let 进度 = { 已提交: false }
      let 收尾说明: string[] = []
      try {
        await 独占运行锁并执行(频道, 操作id, async (): Promise<void> => {
          await 提交回退(存储, 前置.槽, 前置.指针)
          进度.已提交 = true
          // 提交之后是收尾区: 失败只记日志. 令牌由各页面按令牌代数补清, 广播失败时各页面重新取得运行锁时会发现版本变了并刷新
          let 清除说明 = await 执行提交后收尾('清除本机登录令牌', 清除本机登录令牌存储)
          let 广播说明 = await 执行提交后收尾('广播版本已切换', (): void =>
            广播升级消息(频道, { type: '版本已切换', version: 前置.槽.version }),
          )
          for (let 说明 of [清除说明, 广播说明]) {
            if (说明 !== undefined) 收尾说明.push(说明)
          }
        })
        await 记录维护操作(
          存储,
          '回退',
          [`${前置.指针.version} -> ${前置.槽.version} (数据库槽 ${前置.槽.id})`, ...收尾说明].join('. '),
          true,
        )
        return { 结果: '成功' }
      } catch (错误) {
        // 已提交之后只可能是独占运行锁的释放等异常, 指针已经切换, 不能再报告失败
        if (进度.已提交 === true) {
          await 记录维护操作(存储, '回退', `指针已切换, 但收尾出错: ${取说明(错误)}`, true)
          return { 结果: '成功' }
        }
        广播操作取消(频道, 操作id, undefined, 取说明(错误))
        await 记录维护操作(存储, '回退', `数据库槽 ${槽id}: ${取说明(错误)}`, false)
        return {
          结果: '失败',
          说明: 取说明(错误),
          ...(错误 instanceof 独占运行锁超时错误 ? { 被其他页面挡住: true as const } : {}),
        }
      }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    频道.close()
    存储.关闭()
  }
}
