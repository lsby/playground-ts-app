/// <reference lib="webworker" />

import { 串行执行 } from './launcher-context'
import { 恢复未完成的升级 } from './launcher-maintenance'

// 启动器可能被浏览器随时休眠再唤醒, 唤醒时不会再触发 activate. 因此每次唤醒后第一次处理请求时也尝试恢复一次.
// 恢复本身只在拿得到升级锁时才动手, 重复调用是安全的
let 已尝试: Promise<void> | undefined

export function 确保已尝试恢复(): Promise<void> {
  已尝试 ??= 串行执行(恢复未完成的升级)
  return 已尝试
}
