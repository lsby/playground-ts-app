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
  z
    .object({
      id: z.number().int(),
      op: z.literal('复制'),
      fileName: z.string().min(1),
      targetFileName: z.string().min(1),
    })
    .strict(),
  z.object({ id: z.number().int(), op: z.literal('诊断'), fileName: z.string().min(1) }).strict(),
  z
    .object({
      id: z.number().int(),
      op: z.literal('执行SQL'),
      fileName: z.string().min(1),
      sql: z.string(),
      readonly: z.boolean(),
      transaction: z.boolean(),
      maxRows: z.number().int().positive(),
    })
    .strict(),
])
export type 外壳SQLite请求 = z.infer<typeof 外壳SQLite请求模式>

let 单元格模式 = z.union([z.string(), z.number(), z.null()])
export let 结果集模式 = z
  .object({ columns: z.array(z.string()), rows: z.array(z.array(单元格模式)), truncated: z.boolean() })
  .strict()

export let 外壳SQLite成功结果模式 = z.discriminatedUnion('op', [
  z.object({ op: z.literal('导出'), bytes: z.instanceof(Uint8Array) }).strict(),
  z.object({ op: z.literal('导入') }).strict(),
  z
    .object({
      op: z.literal('摘要'),
      migrations: z.array(z.string()),
      migrationEntries: z.array(z.object({ name: z.string(), checksum: z.string() }).strict()),
      integrityProblem: z.string().nullable(),
    })
    .strict(),
  z.object({ op: z.literal('复制') }).strict(),
  z
    .object({
      op: z.literal('诊断'),
      schema: z.array(z.object({ type: z.string(), name: z.string(), sql: z.string().nullable() }).strict()),
      migrations: z.array(z.record(z.string(), 单元格模式)),
      integrityCheck: z.array(z.string()),
    })
    .strict(),
  z.object({ op: z.literal('执行SQL'), resultSets: z.array(结果集模式), changes: z.number().int() }).strict(),
])

export let 外壳SQLite响应模式 = z.discriminatedUnion('ok', [
  z.object({ id: z.number().int(), ok: z.literal(true), result: 外壳SQLite成功结果模式 }).strict(),
  z.object({ id: z.number().int(), ok: z.literal(false), error: z.string(), quota: z.boolean() }).strict(),
])
export type 外壳SQLite响应 = z.infer<typeof 外壳SQLite响应模式>
