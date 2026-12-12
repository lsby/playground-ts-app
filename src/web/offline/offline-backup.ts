import { 备份头, 备份头模式, 备份魔数, 版本号 } from '../../model/offline-version/offline-version'

// 外部备份文件的编码与解析: 8 字节魔数 + 4 字节 (大端) JSON 头长度 + JSON 头 (UTF-8) + SQLite 原始字节.
// 只处理格式与摘要, 不碰数据库. 项目标识, 版本是否登记等业务校验由调用方做

let 魔数字节数 = 8
let 头长度字节数 = 4
// JSON 头只有几百字节, 过大的长度一定是文件损坏或不是备份文件
let 头长度上限 = 1024 * 1024

export async function 计算sha256(字节: Uint8Array<ArrayBuffer>): Promise<string> {
  let 摘要 = new Uint8Array(await crypto.subtle.digest('SHA-256', 字节))
  return Array.from(摘要, (值) => 值.toString(16).padStart(2, '0')).join('')
}

export async function 编码备份(
  项目标识: string,
  版本: 版本号,
  迁移名列表: string[],
  数据库字节: Uint8Array<ArrayBuffer>,
): Promise<Blob> {
  let 头: 备份头 = 备份头模式.parse({
    schemaVersion: 1,
    project: 项目标识,
    version: 版本,
    migrations: 迁移名列表,
    exportedAt: Date.now(),
    sha256: await 计算sha256(数据库字节),
    size: 数据库字节.byteLength,
  })
  let 头字节 = new TextEncoder().encode(JSON.stringify(头))
  let 长度 = new Uint8Array(头长度字节数)
  new DataView(长度.buffer).setUint32(0, 头字节.byteLength)
  return new Blob([new TextEncoder().encode(备份魔数), 长度, 头字节, 数据库字节], { type: 'application/octet-stream' })
}

export type 已解析备份 = { 头: 备份头; 数据库字节: Uint8Array<ArrayBuffer> }

/** 解析并校验备份文件: 魔数, 头格式, 数据长度, sha256. 任何一项不符都抛出带原因的错误 */
export async function 解析备份(内容: ArrayBuffer): Promise<已解析备份> {
  let 字节 = new Uint8Array(内容)
  if (字节.byteLength < 魔数字节数 + 头长度字节数) throw new Error('文件过短, 不是有效的备份文件')
  let 魔数 = new TextDecoder().decode(字节.subarray(0, 魔数字节数))
  if (魔数 !== 备份魔数) throw new Error('文件头不符, 不是本框架导出的备份文件')
  let 头长度 = new DataView(内容, 魔数字节数, 头长度字节数).getUint32(0)
  if (头长度 === 0 || 头长度 > 头长度上限 || 魔数字节数 + 头长度字节数 + 头长度 > 字节.byteLength)
    throw new Error('备份文件的头长度不合法, 文件可能已损坏')
  let 头结果 = 备份头模式.safeParse(
    JSON.parse(new TextDecoder().decode(字节.subarray(魔数字节数 + 头长度字节数, 魔数字节数 + 头长度字节数 + 头长度))),
  )
  if (头结果.success === false) throw new Error(`备份文件头格式不符: ${头结果.error.message}`)
  let 头 = 头结果.data
  let 数据库字节 = 字节.slice(魔数字节数 + 头长度字节数 + 头长度)
  if (数据库字节.byteLength !== 头.size)
    throw new Error(`备份数据长度 (${数据库字节.byteLength}) 与记录 (${头.size}) 不一致, 文件可能被截断`)
  let 实际摘要 = await 计算sha256(数据库字节)
  if (实际摘要 !== 头.sha256) throw new Error('备份数据的 sha256 校验失败, 文件已损坏或被修改')
  return { 头, 数据库字节 }
}

export function 备份文件名(项目标识: string, 版本: 版本号, 扩展名: string): string {
  let 时间 = new Date().toISOString().replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15)
  return `${项目标识}-v${版本}-${时间}${扩展名}`
}
