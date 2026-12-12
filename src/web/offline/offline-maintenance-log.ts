import { 离线存储 } from './offline-store'

/**
 * 记录一次维护操作: 写入维护操作日志 (进入诊断包), 同时在运行日志里留一条来源为 "维护" 的摘要.
 * 日志写入失败不影响操作本身, 只在控制台提示
 */
export async function 记录维护操作(存储: 离线存储, 操作: string, 细节: string, 成功: boolean): Promise<void> {
  let 时间 = Date.now()
  try {
    await 存储.追加维护日志({ at: 时间, operation: 操作, detail: 细节, success: 成功 })
    await 存储.追加运行日志({
      at: 时间,
      level: 成功 ? 'info' : 'error',
      source: '维护',
      message: `${操作}${成功 ? '' : '失败'}: ${细节}`,
    })
  } catch (错误) {
    console.error('写入维护操作日志失败', 错误, 操作, 细节)
  }
}
