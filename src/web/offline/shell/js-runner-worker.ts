/// <reference lib="webworker" />

import type { JS结果集, JS脚本消息, JS页面消息 } from './js-runner-protocol'

// 补丁 js 类型与维护台高级模式的脚本 Worker. 脚本只能通过下面两个函数访问数据库和版本记录, 所有请求都由页面代理.
// 脚本运行前尽量移除 Worker 里的网络和存储入口. 这是尽力而为的限制, 不是安全边界 (同源脚本总能通过别的途径绕开),
// 真正的信任来自补丁签名.
// 注意: 本文件只能 import type. Parcel 会把两个 Worker 共用的模块拆成共享包并用 importScripts 加载, 模块类型的 Worker 不支持它,
// 所以这里不能引入 zod 等与外壳 SQLite Worker 共用的运行时模块, 消息校验手写

declare let self: DedicatedWorkerGlobalScope

let 待处理 = new Map<number, { resolve: (值: unknown) => void; reject: (原因: Error) => void }>()
let 请求序号 = 0
let 发送 = self.postMessage.bind(self)
let 已开始 = false

function 发给页面(消息: JS脚本消息): void {
  发送(消息)
}

function 调用页面(请求: Extract<JS脚本消息, { type: '请求' }>['request']): Promise<unknown> {
  let id = ++请求序号
  return new Promise((resolve, reject) => {
    待处理.set(id, { resolve, reject })
    发给页面({ type: '请求', id, request: 请求 })
  })
}

let 移除的入口 = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'indexedDB',
  'caches',
  'importScripts',
  'Worker',
  'SharedWorker',
  'BroadcastChannel',
  'WebTransport',
]

function 移除入口(): void {
  for (let 名称 of 移除的入口) {
    try {
      Object.defineProperty(self, 名称, { value: undefined, configurable: true, writable: false })
    } catch {
      // 移除不了就保留, 这只是尽力而为的限制
    }
  }
}

/** 脚本拿到的结果集把行转成以列名为键的对象, 比二维数组好用 */
function 转为对象结果集(
  结果集: JS结果集[],
): Array<{ columns: string[]; rows: Array<Record<string, unknown>>; truncated: boolean }> {
  return 结果集.map((项) => ({
    columns: 项.columns,
    truncated: 项.truncated,
    rows: 项.rows.map((行) => Object.fromEntries(项.columns.map((列, 序号) => [列, 行[序号] ?? null]))),
  }))
}

async function 运行(代码: string): Promise<void> {
  let 执行SQL = async (sql: unknown): Promise<unknown> => {
    if (typeof sql !== 'string') throw new Error('执行SQL 的参数必须是字符串')
    let 值 = await 调用页面({ op: '执行SQL', sql })
    return 转为对象结果集(JS结果集数组(值))
  }
  let 读取版本记录 = (): Promise<unknown> => 调用页面({ op: '读取版本记录' })
  移除入口()
  let 异步函数构造器: unknown = Reflect.get(
    Object.getPrototypeOf(async (): Promise<void> => undefined),
    'constructor',
  )
  if (typeof 异步函数构造器 !== 'function') throw new Error('当前环境不支持异步函数')
  let 函数: unknown = Reflect.construct(异步函数构造器, ['执行SQL', '读取版本记录', 代码])
  if (typeof 函数 !== 'function') throw new Error('脚本无法编译')
  let 返回值: unknown = await Reflect.apply(函数, undefined, [执行SQL, 读取版本记录])
  // 函数, symbol 等无法序列化的返回值 JSON.stringify 会得到 undefined
  let 序列化: string | undefined = 返回值 === undefined ? undefined : JSON.stringify(返回值)
  发给页面({ type: '完成', result: 序列化 ?? null })
}

function 读字段(值: unknown, 键: string): unknown {
  return typeof 值 === 'object' && 值 !== null ? Reflect.get(值, 键) : undefined
}

function 是字符串数组(值: unknown): 值 is string[] {
  return Array.isArray(值) && 值.every((项) => typeof 项 === 'string')
}

function 是数据行(值: unknown): 值 is Array<string | number | null> {
  return Array.isArray(值) && 值.every((项) => 项 === null || typeof 项 === 'string' || typeof 项 === 'number')
}

function 是结果集数组(值: unknown): 值 is JS结果集[] {
  return (
    Array.isArray(值) &&
    值.every((项) => {
      let 列 = 读字段(项, 'columns')
      let 行 = 读字段(项, 'rows')
      return (
        是字符串数组(列) &&
        Array.isArray(行) &&
        行.every((单行) => 是数据行(单行)) &&
        typeof 读字段(项, 'truncated') === 'boolean'
      )
    })
  )
}

function JS结果集数组(值: unknown): JS结果集[] {
  if (是结果集数组(值) === false) throw new Error('页面返回了非预期的结果')
  return 值
}

/** 手写的页面消息校验 (见文件头注释) */
function 解析页面消息(数据: unknown): JS页面消息 {
  let 类型 = 读字段(数据, 'type')
  if (类型 === '运行') {
    let 代码 = 读字段(数据, 'code')
    if (typeof 代码 !== 'string') throw new Error('运行消息缺少 code')
    return { type: '运行', code: 代码 }
  }
  if (类型 === '响应') {
    let id = 读字段(数据, 'id')
    if (typeof id !== 'number') throw new Error('响应消息缺少 id')
    if (读字段(数据, 'ok') === true) {
      let 值 = 读字段(数据, 'value')
      if (Array.isArray(值) === false) throw new Error('响应消息缺少 value')
      return { type: '响应', id, ok: true, value: 值 }
    }
    let 错误 = 读字段(数据, 'error')
    if (typeof 错误 !== 'string') throw new Error('响应消息缺少 error')
    return { type: '响应', id, ok: false, error: 错误 }
  }
  throw new Error('未知的页面消息')
}

self.addEventListener('message', (事件: MessageEvent<unknown>) => {
  let 消息 = 解析页面消息(事件.data)
  switch (消息.type) {
    case '运行':
      if (已开始 === true) return
      已开始 = true
      运行(消息.code).catch((错误: unknown): void => {
        发给页面({ type: '失败', message: 错误 instanceof Error ? 错误.message : String(错误) })
      })
      return
    case '响应': {
      let 等待 = 待处理.get(消息.id)
      if (等待 === undefined) return
      待处理.delete(消息.id)
      if (消息.ok === true) 等待.resolve(消息.value)
      else 等待.reject(new Error(消息.error))
      return
    }
  }
})
