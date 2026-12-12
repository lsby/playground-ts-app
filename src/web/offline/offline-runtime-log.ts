import { 离线存储 } from './offline-store'

// 业务页面与业务 API Worker 的运行日志收集: 页面错误, 未处理的 Promise 拒绝, Worker 内未捕获的错误.
// 只在被启动器管理的环境里启动 (调用方判断), 普通 Web 与开发模式不做任何事.
// 写入失败只在控制台提示, 不能再制造新的错误日志. 滚动保留最近 1000 条由存储在写入时裁剪

// 同一条消息在这段时间内只记一次
let 去重窗口毫秒 = 10000
let 消息长度上限 = 2000
let 去重表上限 = 200

// 函数, symbol 等无法序列化的值 JSON.stringify 会得到 undefined
function 尝试序列化(值: unknown): string | undefined {
  return JSON.stringify(值)
}

function 描述错误(值: unknown): string {
  if (值 instanceof Error) return 值.stack ?? `${值.name}: ${值.message}`
  if (typeof 值 === 'string') return 值
  try {
    return 尝试序列化(值) ?? String(值)
  } catch {
    return String(值)
  }
}

export function 启动运行日志收集(来源: '页面' | 'Worker', 存储: 离线存储): void {
  let 最近记录 = new Map<string, number>()

  let 记录 = (消息: string): void => {
    let 截断 = 消息.length > 消息长度上限 ? `${消息.slice(0, 消息长度上限)}...(已截断)` : 消息
    let 现在 = Date.now()
    let 上次 = 最近记录.get(截断)
    if (上次 !== undefined && 现在 - 上次 < 去重窗口毫秒) return
    最近记录.set(截断, 现在)
    if (最近记录.size > 去重表上限) {
      for (let [键, 时间] of 最近记录) if (现在 - 时间 >= 去重窗口毫秒) 最近记录.delete(键)
    }
    存储.追加运行日志({ at: 现在, level: 'error', source: 来源, message: 截断 }).catch((错误: unknown): void => {
      console.error('写入运行日志失败', 错误, 截断)
    })
  }

  globalThis.addEventListener('error', (事件: ErrorEvent): void => {
    let 位置 = 事件.filename === '' ? '' : ` (${事件.filename}:${事件.lineno}:${事件.colno})`
    记录(事件.error === null || 事件.error === undefined ? `${事件.message}${位置}` : 描述错误(事件.error))
  })
  globalThis.addEventListener('unhandledrejection', (事件: PromiseRejectionEvent): void => {
    记录(`未处理的 Promise 拒绝: ${描述错误(事件.reason)}`)
  })
}
