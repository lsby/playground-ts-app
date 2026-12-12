import { z } from 'zod'

// 纯前端离线版本框架的数据契约. 设计见 doc/framework/pwa-offline-design.md

// 协议 2: 版本登记记录增加 cacheName (每次安装或修复都写入新的不可变缓存名); 登录令牌改用代数判断失效; 版本清单可带完整迁移列表
export let 启动器协议版本 = 2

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

// 版本包携带的数据库迁移 (名称与校验和, 按迁移链顺序). 校验和的算法与浏览器端 local-schema.ts 一致
export let 迁移条目模式 = z.object({ name: z.string().min(1), checksum: sha256模式 }).strict()
export type 迁移条目 = z.infer<typeof 迁移条目模式>

// 版本清单: 签名对象是 manifest.json 文件的原始字节
export let 版本清单模式 = z
  .object({
    schemaVersion: z.literal(1),
    version: 版本号模式,
    minLauncherProtocol: z.number().int().positive(),
    latestMigration: z.string(),
    // 完整迁移列表. 旧版本的清单没有它: 没有它的版本无法校验迁移, 导入备份一律拒绝 (见 检查备份迁移兼容)
    migrations: z.array(迁移条目模式).optional(),
    gitCommit: z.string(),
    entry: 相对路径模式,
    files: z.array(z.object({ path: 相对路径模式, sha256: sha256模式, size: z.number().int().nonnegative() }).strict()),
  })
  .strict()
  .refine(
    (清单): boolean => 清单.migrations === undefined || 清单.migrations.at(-1)?.name === 清单.latestMigration,
    'latestMigration 必须等于迁移列表的最后一项',
  )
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

/** 旧启动器 (协议 1) 的缓存命名规则: 每个版本一个固定的缓存名. 只用于启动器激活时给旧登记补 cacheName */
export function 旧版本缓存名(项目标识: string, 版本: 版本号): string {
  return `${项目标识}-app-${版本号模式.parse(版本)}`
}

/** 每次安装或修复生成一个新的, 之后不再改动的缓存名. 登记记录里的 cacheName 才是启动器取文件的依据 */
export function 生成版本缓存名(项目标识: string, 版本: 版本号): string {
  return `${项目标识}-app-${版本号模式.parse(版本)}-${crypto.randomUUID().replaceAll('-', '')}`
}

/** 判断缓存名是不是版本缓存 (新旧两种命名都算), 用于清理没有登记引用的残留 */
export function 是版本缓存名(项目标识: string, 缓存名: string): boolean {
  return (
    缓存名.startsWith(`${项目标识}-app-`) &&
    /^\d+\.\d+\.\d+(?:-[0-9a-f]{32})?$/u.test(缓存名.slice(`${项目标识}-app-`.length))
  )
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
    // 本登记承认的缓存名. 每次安装或修复都写入新缓存, 核对完整后在一个事务里改写它, 提交后才删旧缓存, 所以任何时刻它指向的缓存都是完整的
    cacheName: z.string().min(1),
  })
  .strict()
export type 版本登记 = z.infer<typeof 版本登记模式>

// 协议 1 的登记记录 (没有 cacheName). 只允许出现在启动器激活时的升级函数里, 其余代码一律使用 版本登记模式
export let 旧版本登记模式 = z
  .object({ version: 版本号模式, installedAt: z.number().int(), manifest: 版本清单模式, verified: z.literal(true) })
  .strict()

export let 数据库槽模式 = z
  .object({
    id: z.string().min(1),
    // SQLite 在 IndexedDB 存储中的文件名
    fileName: z.string().min(1),
    version: 版本号模式,
    createdAt: z.number().int(),
    reason: z.enum([
      '首次安装',
      '升级前备份',
      '升级迁移结果',
      '回退前备份',
      '导入前备份',
      '导入备份',
      '维护快照',
      '补丁结果',
      '空数据库',
    ]),
  })
  .strict()
export type 数据库槽 = z.infer<typeof 数据库槽模式>

export let 当前指针模式 = z
  .object({ version: 版本号模式, slotId: z.string().min(1), switchedAt: z.number().int() })
  .strict()
export type 当前指针 = z.infer<typeof 当前指针模式>

export let 升级阶段模式 = z.enum(['下载中', '已下载', '独占中', '已备份', '已迁移', '验证中', '已提交'])
export type 升级阶段 = z.infer<typeof 升级阶段模式>

// 这些阶段内, 新版本允许以校验模式 (隐藏页面) 启动, 并可写入升级日志
export let 校验放行阶段: readonly 升级阶段[] = ['独占中', '已备份', '已迁移', '验证中']

export let 升级失败类型模式 = z.enum(['临时性', '必然性'])
export type 升级失败类型 = z.infer<typeof 升级失败类型模式>

export let 升级日志模式 = z
  .object({
    id: z.string().min(1),
    fromVersion: 版本号模式,
    toVersion: 版本号模式,
    stage: 升级阶段模式,
    startedAt: z.number().int(),
    // 目标版本是否由本次升级新下载; 未提交时只清理本次新下载的版本
    downloadedNew: z.boolean(),
    // 用空数据库升级: 新槽为空库, 不复制当前数据
    emptyDatabase: z.boolean(),
    // 本次升级产生的新槽, 提交前只存在于日志中, 提交时写入槽表; 未提交时需要删除其数据库文件
    stagingSlot: 数据库槽模式.nullable(),
    // 新版本校验模式下由新版本代码写入, 供升级页读取
    failure: z.object({ kind: 升级失败类型模式, message: z.string() }).strict().nullable(),
    // 校验模式下新版本代码 (复制数据库, 迁移, 完整性检查期间) 定期写入的心跳时间. 升级页每个阶段有超时, 大数据库的复制可能比超时更久,
    // 只要心跳还在更新就说明校验仍在进行, 升级页据此延长等待. 旧记录没有这个字段
    progressAt: z.number().int().optional(),
  })
  .strict()
export type 升级日志 = z.infer<typeof 升级日志模式>

/**
 * 判断能否升级到目标版本, 不能时返回原因. 防降级: 目标必须高于当前版本, 且不低于已登记的最高版本.
 * 目标版本已登记 (例如上次升级失败后保留了下载) 时允许等于已登记的最高版本
 */
export function 检查可升级(目标: 版本号, 当前版本: 版本号, 已登记版本: 版本号[]): string | undefined {
  if (比较版本号(目标, 当前版本) <= 0) return `目标版本 ${目标} 不高于当前版本 ${当前版本}`
  for (let 已登记 of 已登记版本) {
    if (比较版本号(目标, 已登记) < 0) return `目标版本 ${目标} 低于本地已登记的版本 ${已登记}, 拒绝降级`
  }
  return undefined
}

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

/**
 * 项目标识的确定性短哈希 (cyrb53, 14 位十六进制). 用于槽文件名的项目归属前缀:
 * 同一 origin 下多个项目共用 indexedDB.databases() 的库列表, 清理时只能凭前缀判断文件是不是本项目的
 */
export function 项目短哈希(项目标识: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < 项目标识.length; i += 1) {
    let 码 = 项目标识.charCodeAt(i)
    h1 = Math.imul(h1 ^ 码, 2654435761)
    h2 = Math.imul(h2 ^ 码, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  let 值 = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return 值.toString(16).padStart(14, '0')
}

/**
 * 新建槽的文件名: `<项目短哈希>-slot-<uuid 去连字符>.db`, 共 55 字节.
 * SQLite 的 IndexedDB VFS 限制文件路径最长 64 字节, 所以不能直接带完整项目标识, 只带定长的短哈希
 */
export function 生成槽文件名(项目标识: string, 槽id: string): string {
  return `${项目短哈希(项目标识)}-slot-${槽id.replaceAll('-', '')}.db`
}

/**
 * 判断库名是不是本项目命名的槽文件 (清理孤立文件时的唯一依据).
 * 旧格式 `slot-<uuid>.db` 没有项目归属, 同 origin 的其他项目可能有同样的文件, 这里一律返回 false, 绝不自动清理
 */
export function 是本项目槽文件名(项目标识: string, 库名: string): boolean {
  return 库名.startsWith(`${项目短哈希(项目标识)}-slot-`) && /^[0-9a-f]{14}-slot-[0-9a-f]{32}\.db$/u.test(库名)
}

export function 框架库名称(项目标识: string): string {
  return `${项目标识}-offline`
}

/**
 * 判断备份里已应用的迁移能否导入到某个版本: 每个迁移都必须在该版本的迁移列表里且校验和一致, 并且构成迁移链的合法前缀
 * (列表前 k 项恰好都已应用, 不多不少). 版本没有迁移列表 (旧清单) 时一律拒绝. 不用名称的字典序判断
 */
export function 检查备份迁移兼容(
  已应用: Array<{ name: string; checksum?: string }>,
  版本清单值: 版本清单,
  版本: string,
): string | undefined {
  let 链 = 版本清单值.migrations
  if (链 === undefined) return `版本 ${版本} 过旧, 无法校验迁移: 该版本的清单没有迁移列表, 拒绝导入备份`
  let 链序号 = new Map(链.map((项, 序号): [string, number] => [项.name, 序号]))
  let 命中序号: number[] = []
  for (let 项 of 已应用) {
    let 序号 = 链序号.get(项.name)
    if (序号 === undefined) return `备份的数据库含有版本 ${版本} 不认识的迁移 ${项.name}, 备份文件与版本不匹配`
    let 期望 = 链[序号]
    if (项.checksum !== undefined && 期望?.checksum !== 项.checksum)
      return `备份里的迁移 ${项.name} 与版本 ${版本} 的校验和不一致`
    命中序号.push(序号)
  }
  if (new Set(命中序号).size !== 命中序号.length) return '备份的迁移记录有重复项'
  let 排序 = [...命中序号].sort((甲, 乙) => 甲 - 乙)
  if (排序.some((序号, 位置) => 序号 !== 位置))
    return `备份的迁移不是版本 ${版本} 迁移链的前缀 (中间缺少迁移), 备份文件与版本不匹配`
  return undefined
}

/**
 * 判断能否回退到某个数据库槽, 不能时返回原因. 版本由槽决定: 槽绑定的版本必须仍有已登记的版本缓存.
 * 槽绑定的版本已被删除 (只保留了槽) 的, 只能导出, 不能切换
 */
export function 检查可回退(槽: 数据库槽 | undefined, 当前指针: 当前指针, 已登记版本: 版本号[]): string | undefined {
  if (槽 === undefined) return '数据库槽不存在'
  if (槽.id === 当前指针.slotId) return '该数据库槽已经是当前使用的槽'
  if (已登记版本.includes(槽.version) === false)
    return `数据库槽绑定的版本 ${槽.version} 已被删除, 这个槽只能导出, 不能切换`
  return undefined
}

// 外部备份文件: 8 字节魔数 + 4 字节 (大端) JSON 头长度 + JSON 头 (UTF-8) + SQLite 原始字节
export let 备份魔数 = 'OFFBKP01'
export let 备份文件扩展名 = '.offbak'
export let 备份头模式 = z
  .object({
    schemaVersion: z.literal(1),
    // 项目标识, 导入时必须与当前项目一致
    project: z.string().min(1),
    // 槽绑定的版本
    version: 版本号模式,
    // 该库 _prisma_migrations 已应用的迁移名
    migrations: z.array(z.string().min(1)),
    exportedAt: z.number().int(),
    // SQLite 字节的 sha256 与长度
    sha256: sha256模式,
    size: z.number().int().positive(),
  })
  .strict()
export type 备份头 = z.infer<typeof 备份头模式>
