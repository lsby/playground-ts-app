import { close, exportDatabase, initSQLiteCore, query, withExistDB } from '@subframe7536/sqlite-wasm'
import { useIdbStorage } from '@subframe7536/sqlite-wasm/idb'
import { z } from 'zod'

// 数据库槽的底层操作 (导出, 导入, 复制, 摘要). 业务 API Worker (升级校验) 和外壳 SQLite Worker (恢复页) 共用.
// 只依赖 sqlite-wasm, 不依赖 kysely 和任何业务代码. 调用方负责持有数据库锁

export function 是空间不足(错误: unknown): boolean {
  if (错误 instanceof DOMException && 错误.name === 'QuotaExceededError') return true
  return 错误 instanceof Error && /quota/iu.test(错误.message)
}

/**
 * @subframe7536/sqlite-wasm 的 withExistDB 按页读取流: 先读一块只取前 32 字节的头 (其余丢弃), 再每页读一块,
 * 且每次读取只取一个分块的开头, 多余部分丢弃, 因此要求分块与页严格对齐. 这里按它的约定重新切块:
 * 头一块 (文件前 32 字节), 之后每页一块. 页大小与页数取自文件头, 与文件实际长度不符时报错
 */
function 创建页对齐流(字节: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array> {
  if (字节.byteLength < 100) throw new Error(`数据库文件过短 (${字节.byteLength} 字节), 不是有效的 SQLite 文件`)
  let 视图 = new DataView(字节.buffer, 字节.byteOffset, 字节.byteLength)
  let 原始页大小 = 视图.getUint16(16)
  let 页大小 = 原始页大小 === 1 ? 65536 : 原始页大小
  let 页数 = 视图.getUint32(28)
  if (页大小 === 0 || 页数 === 0 || 页数 * 页大小 !== 字节.byteLength)
    throw new Error(`数据库文件头与实际长度不一致 (页大小 ${页大小}, 页数 ${页数}, 实际 ${字节.byteLength} 字节)`)
  let 块列表: Uint8Array[] = [字节.slice(0, 32)]
  for (let 序号 = 0; 序号 < 页数; 序号++) 块列表.push(字节.slice(序号 * 页大小, (序号 + 1) * 页大小))
  let 位置 = 0
  return new ReadableStream<Uint8Array>({
    pull(控制器): void {
      let 块 = 块列表[位置++]
      if (块 === undefined) 控制器.close()
      else 控制器.enqueue(块)
    },
  })
}

type 数据库核心 = Awaited<ReturnType<typeof initSQLiteCore>>

async function 打开数据库核心(文件名: string, 附加选项?: Parameters<typeof withExistDB>[1]): Promise<数据库核心> {
  let 选项 = await useIdbStorage(文件名, 附加选项)
  let 原始创建 = 选项.vfsFn
  let 文件系统: unknown
  try {
    return await initSQLiteCore({
      ...选项,
      vfsFn: async (名称, 模块, 配置) => {
        let 实例 = await 原始创建(名称, 模块, 配置)
        文件系统 = 实例
        return 实例
      },
    })
  } catch (错误) {
    // IndexedDB VFS 把真正的底层错误存在 lastError 上, SQLite 对外只报笼统的 "disk I/O error"
    let 底层: unknown = 文件系统 === undefined ? undefined : Reflect.get(Object(文件系统), 'lastError')
    let 附注 = 底层 instanceof Error ? ` (底层错误: ${底层.message})` : ''
    throw new Error(`${错误 instanceof Error ? 错误.message : String(错误)}${附注}`, { cause: 错误 })
  }
}

/** 导出整个数据库文件: 经 SQLite VFS 以共享锁读出 (读取期间不会读到写到一半的页面). 从未写入的空库返回 0 字节 */
export async function 导出数据库文件(文件名: string): Promise<Uint8Array<ArrayBuffer>> {
  let 步骤 = '打开数据库'
  try {
    let 源 = await 打开数据库核心(文件名)
    try {
      步骤 = '导出数据库'
      return await exportDatabase(源.vfs, 源.path)
    } finally {
      步骤 = '关闭数据库'
      await close(源)
    }
  } catch (错误) {
    if (是空间不足(错误) === true) throw 错误
    throw new Error(`${步骤}失败: ${错误 instanceof Error ? 错误.message : String(错误)}`, { cause: 错误 })
  }
}

/** 把整库字节作为已有数据库导入新文件 (目标文件必须不存在或为空) */
export async function 导入数据库文件(目标文件名: string, 字节: Uint8Array<ArrayBuffer>): Promise<void> {
  let 步骤 = '导入到新数据库'
  try {
    let 目标 = await 打开数据库核心(目标文件名, withExistDB(创建页对齐流(字节)))
    步骤 = '关闭新数据库'
    await close(目标)
  } catch (错误) {
    if (是空间不足(错误) === true) throw 错误
    throw new Error(`${步骤}失败: ${错误 instanceof Error ? 错误.message : String(错误)}`, { cause: 错误 })
  }
}

/** 复制数据库. 源库为空 (从未写入) 时不导入, 新库保持为空 */
export async function 复制数据库(源文件名: string, 目标文件名: string): Promise<void> {
  let 字节 = await 导出数据库文件(源文件名)
  if (字节.byteLength === 0) return
  await 导入数据库文件(目标文件名, 字节)
}

/** 检查完整性的原始结果, 有问题时返回说明, 没有问题返回 undefined */
export function 评估完整性结果(完整性行: unknown, 外键违规数: number): string | undefined {
  let 完整性结果 = z.array(z.object({ integrity_check: z.string() }).strict()).parse(完整性行)
  if (完整性结果.length !== 1 || 完整性结果[0]?.integrity_check !== 'ok')
    return `完整性检查失败: ${完整性结果.map((行) => 行.integrity_check).join('; ')}`
  if (外键违规数 !== 0) return `外键检查失败: ${外键违规数} 处违规`
  return undefined
}

export type 槽摘要 = {
  // _prisma_migrations 中已完成且未回滚的迁移名, 按开始时间排序
  迁移名列表: string[]
  // 完整性检查发现的问题; undefined 表示通过
  完整性问题: string | undefined
}

/** 打开槽数据库读取摘要: 已应用的迁移名, 完整性检查. 没有迁移记录表时报错 (不是本框架管理的数据库) */
export async function 读取槽摘要(文件名: string): Promise<槽摘要> {
  let 核心 = await 打开数据库核心(文件名)
  try {
    let 表 = await query(核心, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'`)
    if (表.length === 0) throw new Error('数据库中没有迁移记录表 _prisma_migrations')
    let 迁移行 = z
      .array(z.object({ migration_name: z.string().min(1) }).strict())
      .parse(
        await query(
          核心,
          'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY started_at',
        ),
      )
    let 完整性行 = await query(核心, 'PRAGMA integrity_check')
    let 外键行 = await query(核心, 'PRAGMA foreign_key_check')
    return { 迁移名列表: 迁移行.map((行) => 行.migration_name), 完整性问题: 评估完整性结果(完整性行, 外键行.length) }
  } finally {
    await close(核心)
  }
}
