import { close, exportDatabase, initSQLiteCore, withExistDB } from '@subframe7536/sqlite-wasm'
import { useIdbStorage } from '@subframe7536/sqlite-wasm/idb'
import { Kysely, sql } from 'kysely'
import { z } from 'zod'
import { 升级失败类型, 升级日志, 数据库槽, 校验放行阶段 } from '../../model/offline-version/offline-version'
import { DB } from '../../types/db'
import { 从路径解析版本 } from '../offline/offline-protocol'
import { 删除槽数据库 } from '../offline/offline-slot-file'
import { 离线存储 } from '../offline/offline-store'

// 升级校验模式 (新版本在隐藏 iframe 中启动时). 判断依据: Worker 自身地址 /v/<版本>/ 解析出的版本等于升级日志的
// 目标版本, 且日志阶段在放行范围内. 校验模式下数据库不打开当前指针的槽, 而是打开本次升级的新槽:
// 非空库升级先把当前槽复制到新槽 (先写日志再创建文件), 再在新槽上执行迁移和完整性检查

export class 升级校验错误 extends Error {
  public constructor(
    public readonly 类型: 升级失败类型,
    message: string,
  ) {
    super(message)
  }
}

/** 当前 Worker 所属的版本; 不在启动器管理的 /v/<版本>/ 路径下时为 undefined */
export function 读取自身版本(): string | undefined {
  return 从路径解析版本(self.location.pathname)
}

/** 当前 Worker 处于校验模式时返回升级日志, 否则 undefined */
export async function 读取校验日志(存储: 离线存储): Promise<升级日志 | undefined> {
  let 自身版本 = 读取自身版本()
  if (自身版本 === undefined) return undefined
  let 日志 = await 存储.读升级日志()
  if (日志 === undefined || 日志.toVersion !== 自身版本) return undefined
  if (校验放行阶段.includes(日志.stage) === false) return undefined
  if (日志.failure !== null) throw new 升级校验错误(日志.failure.kind, `升级校验已失败: ${日志.failure.message}`)
  return 日志
}

function 是空间不足(错误: unknown): boolean {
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

/**
 * 复制数据库: 经 SQLite VFS 以共享锁读出整库文件 (读取期间不会读到写到一半的页面), 再作为已有数据库导入新文件.
 * 源库为空 (从未写入) 时不导入, 新库保持为空
 */
async function 打开数据库核心(
  文件名: string,
  附加选项?: Parameters<typeof withExistDB>[1],
): Promise<Awaited<ReturnType<typeof initSQLiteCore>>> {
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

async function 复制数据库(源文件名: string, 目标文件名: string): Promise<void> {
  let 步骤 = '打开源数据库'
  try {
    let 源 = await 打开数据库核心(源文件名)
    let 字节: Uint8Array<ArrayBuffer>
    try {
      步骤 = '导出源数据库'
      字节 = await exportDatabase(源.vfs, 源.path)
    } finally {
      步骤 = '关闭源数据库'
      await close(源)
    }
    if (字节.byteLength === 0) return
    步骤 = '导入到新数据库'
    let 目标 = await 打开数据库核心(目标文件名, withExistDB(创建页对齐流(字节)))
    步骤 = '关闭新数据库'
    await close(目标)
  } catch (错误) {
    if (是空间不足(错误) === true) throw 错误
    throw new Error(`${步骤}失败: ${错误 instanceof Error ? 错误.message : String(错误)}`, { cause: 错误 })
  }
}

async function 创建暂存槽(存储: 离线存储, 日志: 升级日志, 源文件名: string): Promise<数据库槽> {
  let 槽id = crypto.randomUUID()
  let 槽: 数据库槽 = {
    id: 槽id,
    // SQLite 的 IndexedDB VFS 限制文件路径最长 64 字节 (mxPathname), 超出时 open 只会报笼统的 disk I/O error,
    // 所以不带项目标识前缀 (项目标识可能很长), 用 uuid 保证不重名
    fileName: `slot-${槽id.replaceAll('-', '')}.db`,
    version: 日志.toVersion,
    createdAt: Date.now(),
    reason: 日志.emptyDatabase === true ? '空数据库' : '升级迁移结果',
  }
  // 先写日志再创建文件: 断电后恢复逻辑才知道要删哪个文件
  await 存储.更新升级日志(日志.id, (旧) => ({ ...旧, stagingSlot: 槽 }))
  if (日志.emptyDatabase === false) {
    try {
      await 复制数据库(源文件名, 槽.fileName)
    } catch (错误) {
      throw new 升级校验错误(
        是空间不足(错误) ? '临时性' : '必然性',
        `复制数据库失败: ${错误 instanceof Error ? 错误.message : String(错误)}`,
      )
    }
  }
  await 存储.更新升级日志(日志.id, (旧) => ({ ...旧, stage: '已备份' }))
  return 槽
}

/** 确定校验模式使用的新槽: 没有则创建 (复制); 上次复制到一半被打断则删除后重建; 已备份之后直接复用 */
export async function 准备校验槽(存储: 离线存储, 日志: 升级日志): Promise<数据库槽> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) throw new Error('尚未安装任何版本, 无法执行升级校验')
  let 当前槽 = await 存储.读数据库槽(指针.slotId)
  if (当前槽 === undefined) throw new Error(`当前指针指向的数据库槽不存在: ${指针.slotId}`)

  if (日志.stagingSlot === null) return await 创建暂存槽(存储, 日志, 当前槽.fileName)
  if (日志.stage === '独占中') {
    await 删除槽数据库(日志.stagingSlot.fileName)
    let 重建 = 日志.stagingSlot
    if (日志.emptyDatabase === false) {
      try {
        await 复制数据库(当前槽.fileName, 重建.fileName)
      } catch (错误) {
        throw new 升级校验错误(
          是空间不足(错误) ? '临时性' : '必然性',
          `复制数据库失败: ${错误 instanceof Error ? 错误.message : String(错误)}`,
        )
      }
    }
    await 存储.更新升级日志(日志.id, (旧) => ({ ...旧, stage: '已备份' }))
  }
  return 日志.stagingSlot
}

/** 迁移之后的完整性检查: integrity_check 必须只返回 ok, foreign_key_check 必须没有任何违规 */
export async function 校验数据库完整性(数据库: Kysely<DB>): Promise<void> {
  let 完整性 = await sql<Record<string, unknown>>`PRAGMA integrity_check`.execute(数据库)
  let 完整性结果 = z.array(z.object({ integrity_check: z.string() }).strict()).parse(完整性.rows)
  if (完整性结果.length !== 1 || 完整性结果[0]?.integrity_check !== 'ok')
    throw new 升级校验错误('必然性', `完整性检查失败: ${完整性结果.map((行) => 行.integrity_check).join('; ')}`)
  let 外键 = await sql<Record<string, unknown>>`PRAGMA foreign_key_check`.execute(数据库)
  if (外键.rows.length !== 0) throw new 升级校验错误('必然性', `外键检查失败: ${外键.rows.length} 处违规`)
}

export async function 标记已迁移(存储: 离线存储, 日志id: string): Promise<void> {
  await 存储.更新升级日志(日志id, (旧) => ({ ...旧, stage: '已迁移' }))
}

/** 把失败写进日志 (只写第一次), 供升级页读取 */
export async function 记录校验失败(存储: 离线存储, 日志id: string, 错误: unknown): Promise<void> {
  let 类型: 升级失败类型 = 错误 instanceof 升级校验错误 ? 错误.类型 : '必然性'
  let 说明 = 错误 instanceof Error ? 错误.message : String(错误)
  try {
    await 存储.更新升级日志(日志id, (旧) =>
      旧.failure === null ? { ...旧, failure: { kind: 类型, message: 说明 } } : 旧,
    )
  } catch (写入错误) {
    // 日志已被清理 (升级页已放弃) 时无处可写, 但不能吞掉
    console.error('写入升级校验失败原因失败', 写入错误, 说明)
  }
}
