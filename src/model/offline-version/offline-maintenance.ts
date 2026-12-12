import { z } from 'zod'
import {
  升级日志模式,
  当前指针模式,
  数据库槽模式,
  清单文件名,
  清单签名文件名,
  版本号模式,
  版本清单模式,
  版本登记模式,
  运行日志模式,
  type 版本号,
  type 版本清单,
} from './offline-version'

// 离线版本框架的维护类文件格式: 补丁, 离线安装包, 诊断包. 设计见 doc/framework/pwa-offline-design.md 第 10, 11 节
// 本文件只含 Zod 模式和纯函数, 不依赖 Node 与浏览器 API, 开发者工具和浏览器端共用

// 字节与文本

export function 文本转字节(文本: string): Uint8Array {
  return new TextEncoder().encode(文本)
}

export function 字节转文本(字节: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(字节)
}

let base64字符表 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function 字节转base64(字节: Uint8Array): string {
  let 结果 = ''
  for (let 起点 = 0; 起点 < 字节.length; 起点 += 3) {
    let 甲 = 字节[起点] ?? 0
    let 乙 = 字节[起点 + 1] ?? 0
    let 丙 = 字节[起点 + 2] ?? 0
    let 剩余 = 字节.length - 起点
    结果 += base64字符表.charAt(甲 >> 2)
    结果 += base64字符表.charAt(((甲 & 3) << 4) | (乙 >> 4))
    结果 += 剩余 > 1 ? base64字符表.charAt(((乙 & 15) << 2) | (丙 >> 6)) : '='
    结果 += 剩余 > 2 ? base64字符表.charAt(丙 & 63) : '='
  }
  return 结果
}

// 严格解码: 只接受标准字母表, 长度为 4 的倍数, 填充位置合法, 不容忍空白
export function base64转字节(文本: string): Uint8Array {
  if (文本.length % 4 !== 0 || /^[A-Za-z0-9+/]*={0,2}$/u.test(文本) === false) throw new Error('非法的 base64')
  let 填充数 = 文本.endsWith('==') ? 2 : 文本.endsWith('=') ? 1 : 0
  let 结果 = new Uint8Array((文本.length / 4) * 3 - 填充数)
  let 写入位置 = 0
  for (let 起点 = 0; 起点 < 文本.length; 起点 += 4) {
    let 值 = [0, 1, 2, 3].map((偏移): number => {
      let 字符 = 文本.charAt(起点 + 偏移)
      return 字符 === '=' ? 0 : base64字符表.indexOf(字符)
    })
    let 合并 = ((值[0] ?? 0) << 18) | ((值[1] ?? 0) << 12) | ((值[2] ?? 0) << 6) | (值[3] ?? 0)
    for (let 字节序号 = 0; 字节序号 < 3; 字节序号++) {
      if (写入位置 < 结果.length) {
        结果[写入位置] = (合并 >> (16 - 8 * 字节序号)) & 255
        写入位置 += 1
      }
    }
  }
  return 结果
}

// 补丁文件
// 外层 JSON: { schemaVersion: 1, payload: <载荷 JSON 字节的 base64>, signature: <对载荷原始字节的 Ed25519 签名的 base64> }
// 签名对象是 payload 解码后的原始字节 (不是 JSON 重新序列化的结果). 版本, 补丁, 安装包共用同一把签名密钥

export let 补丁文件扩展名 = '.lsbypatch'

export let 补丁文件模式 = z
  .object({ schemaVersion: z.literal(1), payload: z.string().min(1), signature: z.string().min(1) })
  .strict()
export type 补丁文件 = z.infer<typeof 补丁文件模式>

export let 补丁类型模式 = z.enum(['sql', 'js'])
export type 补丁类型 = z.infer<typeof 补丁类型模式>

export let 补丁载荷模式 = z
  .object({
    schemaVersion: z.literal(1),
    project: z.string().min(1),
    patchId: z.string().min(1),
    // 毫秒时间戳
    createdAt: z.number().int(),
    // 给用户看的说明
    description: z.string().min(1),
    applicable: z
      .object({
        // 适用的版本号 (当前指针所指的版本), 至少一个
        versions: z.array(版本号模式).min(1),
        // 非 null 时, 当前版本清单的迁移列表的最后一项必须与之相同 (清单没有迁移列表时拒绝, 不用 latestMigration 兜底)
        latestMigration: z.string().min(1).nullable(),
      })
      .strict(),
    // sql: code 是在事务中执行的 SQL; js: code 是在独立 Worker 中运行的脚本
    kind: 补丁类型模式,
    code: z.string().min(1),
  })
  .strict()
export type 补丁载荷 = z.infer<typeof 补丁载荷模式>

export type 补丁外层解析结果 = { 载荷字节: Uint8Array; 签名: string }

// 第一步: 解析外层并取出待验签的载荷字节. 此时载荷内容尚不可信, 必须先验签
export function 解析补丁外层(文本: string): 补丁外层解析结果 {
  let 外层 = 补丁文件模式.parse(JSON.parse(文本))
  return { 载荷字节: base64转字节(外层.payload), 签名: 外层.signature }
}

// 第二步 (验签通过后): 解析载荷
export function 解析补丁载荷(载荷字节: Uint8Array): 补丁载荷 {
  return 补丁载荷模式.parse(JSON.parse(字节转文本(载荷字节)))
}

export function 序列化补丁文件(载荷: 补丁载荷, 载荷字节: Uint8Array, 签名: string): string {
  补丁载荷模式.parse(载荷)
  return `${JSON.stringify(补丁文件模式.parse({ schemaVersion: 1, payload: 字节转base64(载荷字节), signature: 签名 }), null, 2)}\n`
}

// 返回不适用的原因, 适用时返回 undefined
export function 检查补丁适用(
  载荷: 补丁载荷,
  项目标识: string,
  当前版本: 版本号,
  当前清单: Pick<版本清单, 'migrations'>,
): string | undefined {
  if (载荷.project !== 项目标识) return `补丁属于项目 ${载荷.project}, 与当前项目 ${项目标识} 不符`
  if (载荷.applicable.versions.includes(当前版本) === false)
    return `补丁只适用于版本 ${载荷.applicable.versions.join(', ')}, 当前版本是 ${当前版本}`
  if (载荷.applicable.latestMigration !== null) {
    if (当前清单.migrations === undefined)
      return `版本 ${当前版本} 过旧, 无法校验迁移: 清单没有迁移列表, 拒绝应用要求迁移条件的补丁`
    let 最新迁移 = 当前清单.migrations.at(-1)?.name
    if (载荷.applicable.latestMigration !== 最新迁移)
      return `补丁要求最新迁移为 ${载荷.applicable.latestMigration}, 当前是 ${最新迁移 ?? '无'}`
  }
  return undefined
}

// 离线安装包
// 二进制布局 (大端):
//   [0, 8)            魔数 "LSBYOFP1" (ASCII)
//   [8, 12)           JSON 头长度 N, uint32
//   [12, 12 + N)      JSON 头 (UTF-8)
//   [12 + N, 末尾)    各文件内容依次紧密拼接, 无间隙, 无多余尾部
// 头中 files[].offset 相对 "数据区" 起点 (12 + N), size 为字节数, path 相对版本目录 (与 manifest.json 中的 path 同一坐标).
// 必须包含 manifest.json 和 manifest.sig. 包本身不额外签名: 安装时用与在线安装相同的流程验签并逐文件校验哈希

export let 安装包魔数 = 'LSBYOFP1'
export let 安装包扩展名 = '.lsbyofp'
let 魔数长度 = 8
let 头长度字段长度 = 4
let 头长度上限 = 16 * 1024 * 1024

let 包内路径模式 = z
  .string()
  .min(1)
  .refine(
    (值): boolean =>
      值.startsWith('/') === false &&
      值.includes('\\') === false &&
      值.split('/').every((段): boolean => 段 !== '..' && 段 !== '.' && 段 !== ''),
    '非法包内路径',
  )

export let 安装包头模式 = z
  .object({
    schemaVersion: z.literal(1),
    project: z.string().min(1),
    version: 版本号模式,
    files: z.array(
      z
        .object({ path: 包内路径模式, offset: z.number().int().nonnegative(), size: z.number().int().nonnegative() })
        .strict(),
    ),
  })
  .strict()
export type 安装包头 = z.infer<typeof 安装包头模式>

export type 安装包文件区间 = { path: string; offset: number; size: number }
export type 安装包解析结果 = {
  头: 安装包头
  // offset 已换算成相对整个安装包字节的绝对位置
  文件: 安装包文件区间[]
}

function 校验头(头: 安装包头, 数据区长度: number): void {
  let 路径集合 = new Set<string>()
  for (let 文件 of 头.files) {
    if (路径集合.has(文件.path) === true) throw new Error(`安装包中路径重复: ${文件.path}`)
    路径集合.add(文件.path)
    if (文件.offset + 文件.size > 数据区长度) throw new Error(`安装包文件越界: ${文件.path}`)
  }
  if (路径集合.has(清单文件名) === false || 路径集合.has(清单签名文件名) === false)
    throw new Error(`安装包必须包含 ${清单文件名} 和 ${清单签名文件名}`)
  let 排序 = [...头.files].sort((甲, 乙): number =>
    甲.offset === 乙.offset ? 甲.size - 乙.size : 甲.offset - 乙.offset,
  )
  let 游标 = 0
  for (let 文件 of 排序) {
    if (文件.offset < 游标) throw new Error(`安装包文件区间重叠: ${文件.path}`)
    if (文件.offset > 游标) throw new Error(`安装包文件之间存在间隙: ${文件.path}`)
    游标 = 文件.offset + 文件.size
  }
  if (游标 !== 数据区长度) throw new Error('安装包末尾存在未登记的多余数据')
}

// 从完整字节解析头并检查越界, 重叠, 间隙, 尾部多余数据. 不读取也不校验文件内容
export function 解析安装包(字节: Uint8Array): 安装包解析结果 {
  if (字节.length < 魔数长度 + 头长度字段长度) throw new Error('安装包过短')
  if (字节字符串(字节.subarray(0, 魔数长度)) !== 安装包魔数) throw new Error('不是离线安装包 (魔数不符)')
  let 头长度 = new DataView(字节.buffer, 字节.byteOffset + 魔数长度, 头长度字段长度).getUint32(0, false)
  if (头长度 === 0 || 头长度 > 头长度上限) throw new Error('安装包头长度异常')
  let 数据区起点 = 魔数长度 + 头长度字段长度 + 头长度
  if (数据区起点 > 字节.length) throw new Error('安装包头被截断')
  let 头 = 安装包头模式.parse(JSON.parse(字节转文本(字节.subarray(魔数长度 + 头长度字段长度, 数据区起点))))
  校验头(头, 字节.length - 数据区起点)
  return {
    头,
    文件: 头.files.map(
      (文件): 安装包文件区间 => ({ path: 文件.path, offset: 数据区起点 + 文件.offset, size: 文件.size }),
    ),
  }
}

function 字节字符串(字节: Uint8Array): string {
  return Array.from(字节, (值): string => String.fromCharCode(值)).join('')
}

export function 读取安装包文件(字节: Uint8Array, 解析结果: 安装包解析结果, 路径: string): Uint8Array {
  let 区间 = 解析结果.文件.find((文件): boolean => 文件.path === 路径)
  if (区间 === undefined) throw new Error(`安装包中没有文件: ${路径}`)
  return 字节.subarray(区间.offset, 区间.offset + 区间.size)
}

// 按给定的 (已排好顺序的) 文件拼出安装包字节
export function 构造安装包(
  项目: string,
  版本: 版本号,
  文件列表: readonly { path: string; 内容: Uint8Array }[],
): Uint8Array {
  let 偏移 = 0
  let 头文件 = 文件列表.map((文件): 安装包头['files'][number] => {
    let 项 = { path: 文件.path, offset: 偏移, size: 文件.内容.length }
    偏移 += 文件.内容.length
    return 项
  })
  let 头 = 安装包头模式.parse({ schemaVersion: 1, project: 项目, version: 版本, files: 头文件 })
  校验头(头, 偏移)
  let 头字节 = 文本转字节(JSON.stringify(头))
  let 结果 = new Uint8Array(魔数长度 + 头长度字段长度 + 头字节.length + 偏移)
  结果.set(文本转字节(安装包魔数), 0)
  new DataView(结果.buffer).setUint32(魔数长度, 头字节.length, false)
  结果.set(头字节, 魔数长度 + 头长度字段长度)
  let 写入位置 = 魔数长度 + 头长度字段长度 + 头字节.length
  for (let 文件 of 文件列表) {
    结果.set(文件.内容, 写入位置)
    写入位置 += 文件.内容.length
  }
  return 结果
}

// 浏览器端用清单 (验签后) 与包头交叉检查: 版本一致, 包内文件恰好是 manifest.json, manifest.sig 加清单列出的全部文件
export function 检查安装包与清单一致(头: 安装包头, 清单: 版本清单): string | undefined {
  版本清单模式.parse(清单)
  if (头.version !== 清单.version) return `安装包版本 ${头.version} 与清单版本 ${清单.version} 不一致`
  let 包内路径 = new Set(头.files.map((文件): string => 文件.path))
  let 期望路径 = new Set([清单文件名, 清单签名文件名, ...清单.files.map((文件): string => 文件.path)])
  for (let 路径 of 期望路径) if (包内路径.has(路径) === false) return `安装包缺少文件: ${路径}`
  for (let 路径 of 包内路径) if (期望路径.has(路径) === false) return `安装包包含清单之外的文件: ${路径}`
  return undefined
}

// 诊断包
// 单个 JSON 文件. 大部分字段复用 offline-version.ts 的模式; 浏览器端导出前用本模式校验, 开发者工具读取时再校验一次

export let 诊断包文件扩展名 = '.json'

export let 缓存核对结果模式 = z.enum(['一致', '缺失', '不一致', '未核对'])
export type 缓存核对结果 = z.infer<typeof 缓存核对结果模式>

export let 维护操作日志模式 = z
  .object({
    at: z.number().int(),
    // 例如 "应用补丁", "安装离线安装包", "回退", "导入备份", "进入维护台"
    operation: z.string().min(1),
    detail: z.string(),
    success: z.boolean(),
  })
  .strict()
export type 维护操作日志 = z.infer<typeof 维护操作日志模式>

let 数据库行模式 = z.record(z.string(), z.union([z.string(), z.number(), z.null()]))

export let 诊断包模式 = z
  .object({
    schemaVersion: z.literal(1),
    // 毫秒时间戳
    generatedAt: z.number().int(),
    project: z.string().min(1),
    environment: z
      .object({
        userAgent: z.string(),
        // 来自 navigator.storage.estimate(), 不可用时为 null
        storageUsage: z.number().int().nonnegative().nullable(),
        storageQuota: z.number().int().nonnegative().nullable(),
        // navigator.storage.persisted(), 不可用时为 null
        persisted: z.boolean().nullable(),
        // 启动器协议版本, 启动器不可用时为 null
        launcherProtocol: z.number().int().positive().nullable(),
        launcherState: z.string(),
      })
      .strict(),
    // 没有当前指针 (尚未安装) 时为 null
    currentPointer: 当前指针模式.nullable(),
    versions: z.array(
      z.object({ registration: 版本登记模式, cache: 缓存核对结果模式, cacheProblems: z.array(z.string()) }).strict(),
    ),
    slots: z.array(数据库槽模式),
    upgradeJournal: 升级日志模式.nullable(),
    // 数据库无法打开时为 null, 并在 databaseError 说明原因
    database: z
      .object({
        // 来自 sqlite_master: 每个对象的 type, name, sql
        schema: z.array(z.object({ type: z.string(), name: z.string(), sql: z.string().nullable() }).strict()),
        // _prisma_migrations 表的行 (无此表时为空数组)
        migrations: z.array(数据库行模式),
        // PRAGMA integrity_check 的全部返回行; 只有单行 "ok" 才算通过
        integrityCheck: z.array(z.string()),
      })
      .strict()
      .nullable(),
    databaseError: z.string().nullable(),
    runtimeLogs: z.array(运行日志模式),
    maintenanceLogs: z.array(维护操作日志模式),
    // 用户明确勾选时才附带. data 是数据库文件字节的 base64
    databaseFile: z
      .object({ slotId: z.string().min(1), fileName: z.string().min(1), data: z.string() })
      .strict()
      .nullable(),
  })
  .strict()
export type 诊断包 = z.infer<typeof 诊断包模式>

export function 解析诊断包(文本: string): 诊断包 {
  return 诊断包模式.parse(JSON.parse(文本))
}

export function 完整性检查通过(诊断: 诊断包): boolean | undefined {
  if (诊断.database === null) return undefined
  return 诊断.database.integrityCheck.length === 1 && 诊断.database.integrityCheck[0] === 'ok'
}
