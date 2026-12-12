import { z } from 'zod'
import { 版本登记模式 } from '../../../model/offline-version/offline-version'

// JS 脚本 Worker (补丁的 js 类型, 维护台高级模式) 与页面之间的消息契约.
// 脚本只有两项能力, 都经页面代理: 对目标槽执行 SQL 并取结果, 读取版本登记记录

export let JS能力请求模式 = z.discriminatedUnion('op', [
  z.object({ op: z.literal('执行SQL'), sql: z.string() }).strict(),
  z.object({ op: z.literal('读取版本记录') }).strict(),
])

// Worker -> 页面. 脚本自己也能往外 postMessage, 所以页面必须校验每一条消息
export let JS脚本消息模式 = z.discriminatedUnion('type', [
  z.object({ type: z.literal('请求'), id: z.number().int(), request: JS能力请求模式 }).strict(),
  // result 是脚本返回值的 JSON 文本, 脚本没有返回值时为 null
  z.object({ type: z.literal('完成'), result: z.string().nullable() }).strict(),
  z.object({ type: z.literal('失败'), message: z.string() }).strict(),
])
export type JS脚本消息 = z.infer<typeof JS脚本消息模式>

export let JS结果集模式 = z
  .object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
    truncated: z.boolean(),
  })
  .strict()
export type JS结果集 = z.infer<typeof JS结果集模式>

// 页面 -> Worker
export let JS页面消息模式 = z.union([
  z.object({ type: z.literal('运行'), code: z.string() }).strict(),
  z
    .object({
      type: z.literal('响应'),
      id: z.number().int(),
      ok: z.literal(true),
      value: z.union([z.array(JS结果集模式), z.array(版本登记模式)]),
    })
    .strict(),
  z.object({ type: z.literal('响应'), id: z.number().int(), ok: z.literal(false), error: z.string() }).strict(),
])
export type JS页面消息 = z.infer<typeof JS页面消息模式>
