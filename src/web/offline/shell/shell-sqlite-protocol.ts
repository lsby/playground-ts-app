import { z } from 'zod'

// 外壳 SQLite Worker 的消息契约

export let 外壳SQLite请求模式 = z.discriminatedUnion('op', [
  z.object({ id: z.number().int(), op: z.literal('导出'), fileName: z.string().min(1) }).strict(),
  z
    .object({
      id: z.number().int(),
      op: z.literal('导入'),
      fileName: z.string().min(1),
      bytes: z.instanceof(Uint8Array),
    })
    .strict(),
  z.object({ id: z.number().int(), op: z.literal('摘要'), fileName: z.string().min(1) }).strict(),
])
export type 外壳SQLite请求 = z.infer<typeof 外壳SQLite请求模式>

export let 外壳SQLite成功结果模式 = z.discriminatedUnion('op', [
  z.object({ op: z.literal('导出'), bytes: z.instanceof(Uint8Array) }).strict(),
  z.object({ op: z.literal('导入') }).strict(),
  z
    .object({ op: z.literal('摘要'), migrations: z.array(z.string()), integrityProblem: z.string().nullable() })
    .strict(),
])

export let 外壳SQLite响应模式 = z.discriminatedUnion('ok', [
  z.object({ id: z.number().int(), ok: z.literal(true), result: 外壳SQLite成功结果模式 }).strict(),
  z.object({ id: z.number().int(), ok: z.literal(false), error: z.string(), quota: z.boolean() }).strict(),
])
export type 外壳SQLite响应 = z.infer<typeof 外壳SQLite响应模式>
