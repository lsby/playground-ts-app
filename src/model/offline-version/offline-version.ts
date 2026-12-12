import { z } from 'zod'

// 纯前端离线版本框架的数据契约. 设计见 doc/framework/pwa-offline-design.md

export let 启动器协议版本 = 1

export let 版本号模式 = z.string().regex(/^\d+\.\d+\.\d+$/u)
export type 版本号 = z.infer<typeof 版本号模式>

export function 比较版本号(甲: 版本号, 乙: 版本号): number {
  let 甲段 = 版本号模式.parse(甲).split('.').map(Number)
  let 乙段 = 版本号模式.parse(乙).split('.').map(Number)
  for (let 序号 = 0; 序号 < 3; 序号++) {
    let 差 = (甲段[序号] ?? 0) - (乙段[序号] ?? 0)
    if (差 !== 0) return 差
  }
  return 0
}

let sha256模式 = z.string().regex(/^[0-9a-f]{64}$/u)
// 相对版本目录的路径, 禁止跳出目录
let 相对路径模式 = z
  .string()
  .min(1)
  .refine((值): boolean => 值.startsWith('/') === false && 值.split('/').includes('..') === false, '非法相对路径')

export let 清单文件名 = 'manifest.json'
export let 清单签名文件名 = 'manifest.sig'
export let 版本列表文件名 = 'versions.json'
export let 版本列表签名文件名 = 'versions.sig'
export let 版本目录前缀 = 'v/'

// 版本清单: 签名对象是 manifest.json 文件的原始字节
export let 版本清单模式 = z
  .object({
    schemaVersion: z.literal(1),
    version: 版本号模式,
    minLauncherProtocol: z.number().int().positive(),
    latestMigration: z.string(),
    gitCommit: z.string(),
    entry: 相对路径模式,
    files: z.array(z.object({ path: 相对路径模式, sha256: sha256模式, size: z.number().int().nonnegative() }).strict()),
  })
  .strict()
export type 版本清单 = z.infer<typeof 版本清单模式>

// 版本列表: 服务器只放最新版本. 签名对象是 versions.json 文件的原始字节
export let 版本列表模式 = z.object({ schemaVersion: z.literal(1), latest: 版本号模式 }).strict()
export type 版本列表 = z.infer<typeof 版本列表模式>

// 启动器外壳 (引导页, 恢复页) 的文件列表, 由启动器安装时缓存. 外壳不随业务版本变化
export let 外壳清单文件名 = 'shell-manifest.json'
export let 外壳清单模式 = z.object({ schemaVersion: z.literal(1), files: z.array(相对路径模式) }).strict()
export type 外壳清单 = z.infer<typeof 外壳清单模式>

export function 版本目录(版本: 版本号): string {
  return `${版本目录前缀}${版本号模式.parse(版本)}/`
}

export function 版本缓存名(项目标识: string, 版本: 版本号): string {
  return `${项目标识}-app-${版本号模式.parse(版本)}`
}

export function 清单总大小(清单: 版本清单): number {
  return 清单.files.reduce((和, 文件): number => 和 + 文件.size, 0)
}

// 框架库 (IndexedDB) 中的记录

export let 版本登记模式 = z
  .object({
    version: 版本号模式,
    installedAt: z.number().int(),
    manifest: 版本清单模式,
    // 只有为 true 时, 对应的缓存才被承认
    verified: z.literal(true),
  })
  .strict()
export type 版本登记 = z.infer<typeof 版本登记模式>

export let 数据库槽模式 = z
  .object({
    id: z.string().min(1),
    // SQLite 在 IndexedDB 存储中的文件名
    fileName: z.string().min(1),
    version: 版本号模式,
    createdAt: z.number().int(),
    reason: z.enum(['首次安装', '升级前备份', '升级迁移结果', '回退前备份', '导入前备份', '维护快照', '空数据库']),
  })
  .strict()
export type 数据库槽 = z.infer<typeof 数据库槽模式>

export let 当前指针模式 = z
  .object({ version: 版本号模式, slotId: z.string().min(1), switchedAt: z.number().int() })
  .strict()
export type 当前指针 = z.infer<typeof 当前指针模式>

export let 升级阶段模式 = z.enum(['下载中', '已下载', '独占中', '已备份', '已迁移', '验证中', '已提交'])
export type 升级阶段 = z.infer<typeof 升级阶段模式>

export let 升级日志模式 = z
  .object({
    id: z.string().min(1),
    fromVersion: 版本号模式,
    toVersion: 版本号模式,
    stage: 升级阶段模式,
    startedAt: z.number().int(),
    // 本次升级产生, 未提交时需要清理的槽
    stagingSlotIds: z.array(z.string()),
  })
  .strict()
export type 升级日志 = z.infer<typeof 升级日志模式>

export let 运行日志模式 = z
  .object({
    at: z.number().int(),
    level: z.enum(['info', 'warn', 'error']),
    source: z.enum(['启动器', '页面', 'Worker', '升级', '维护']),
    message: z.string(),
  })
  .strict()
export type 运行日志 = z.infer<typeof 运行日志模式>

export let 框架库表名 = {
  键值: 'kv',
  版本登记: 'versions',
  数据库槽: 'slots',
  运行日志: 'logs',
  维护日志: 'maintenance-logs',
} as const
export let 框架库键 = { 当前指针: 'current', 升级日志: 'upgrade-journal', 启动器协议: 'launcher-protocol' } as const

export function 框架库名称(项目标识: string): string {
  return `${项目标识}-offline`
}
