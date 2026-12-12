import { 版本登记 } from '../../../model/offline-version/offline-version'
import { JS结果集, JS脚本消息模式, JS页面消息 } from './js-runner-protocol'

// 在独立 Worker 里运行 JS 脚本 (补丁的 js 类型, 维护台高级模式). 脚本只有两项能力: 对目标槽执行 SQL 并取结果, 读取版本记录

export type JS能力 = { 执行SQL: (sql: string) => Promise<JS结果集[]>; 读取版本记录: () => Promise<版本登记[]> }

let 默认超时毫秒 = 120000

/** 运行脚本, 返回脚本返回值的 JSON 文本 (没有返回值时为 undefined). 超时, 脚本抛错, Worker 异常都会抛出 */
export function 运行JS脚本(代码: string, 能力: JS能力, 超时毫秒: number = 默认超时毫秒): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    let Worker实例 = new Worker(new URL('./js-runner-worker.ts', import.meta.url), { type: 'module' })
    let 已结束 = false
    let 结束 = (动作: () => void): void => {
      if (已结束 === true) return
      已结束 = true
      clearTimeout(定时器)
      Worker实例.terminate()
      动作()
    }
    let 定时器 = setTimeout(() => 结束(() => reject(new Error(`脚本运行超过 ${超时毫秒 / 1000} 秒, 已终止`))), 超时毫秒)
    let 回复 = (消息: JS页面消息): void => {
      if (已结束 === false) Worker实例.postMessage(消息)
    }
    Worker实例.onerror = (事件): void => 结束(() => reject(new Error(`脚本 Worker 异常: ${事件.message}`)))
    Worker实例.onmessage = (事件: MessageEvent<unknown>): void => {
      let 解析 = JS脚本消息模式.safeParse(事件.data)
      if (解析.success === false) {
        结束(() => reject(new Error('脚本 Worker 发来了不合法的消息')))
        return
      }
      let 消息 = 解析.data
      switch (消息.type) {
        case '完成':
          结束(() => resolve(消息.result ?? undefined))
          return
        case '失败':
          结束(() => reject(new Error(消息.message)))
          return
        case '请求': {
          let id = 消息.id
          let 处理 = 消息.request.op === '执行SQL' ? 能力.执行SQL(消息.request.sql) : 能力.读取版本记录()
          处理.then(
            (值): void => 回复({ type: '响应', id, ok: true, value: 值 }),
            (错误: unknown): void =>
              回复({ type: '响应', id, ok: false, error: 错误 instanceof Error ? 错误.message : String(错误) }),
          )
          return
        }
      }
    }
    回复({ type: '运行', code: 代码 })
  })
}
