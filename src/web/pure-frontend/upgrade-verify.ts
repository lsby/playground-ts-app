import { Kysely, sql } from 'kysely'
import { 项目标识 } from '../../app/meta-info'
import {
  升级失败类型,
  升级日志,
  数据库槽,
  校验放行阶段,
  生成槽文件名,
} from '../../model/offline-version/offline-version'
import { DB } from '../../types/db'
import { 从路径解析版本 } from '../offline/offline-protocol'
import { 删除槽数据库 } from '../offline/offline-slot-file'
import { 离线存储 } from '../offline/offline-store'
import { 复制数据库, 是空间不足, 评估完整性结果 } from '../offline/sqlite-slot-ops'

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

async function 创建暂存槽(存储: 离线存储, 日志: 升级日志, 源文件名: string): Promise<数据库槽> {
  let 槽id = crypto.randomUUID()
  let 槽: 数据库槽 = {
    id: 槽id,
    // SQLite 的 IndexedDB VFS 限制文件路径最长 64 字节 (mxPathname), 超出时 open 只会报笼统的 disk I/O error,
    // 所以只带项目短哈希前缀 (不带完整项目标识), 用 uuid 保证不重名
    fileName: 生成槽文件名(项目标识, 槽id),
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
  let 外键 = await sql<Record<string, unknown>>`PRAGMA foreign_key_check`.execute(数据库)
  let 问题 = 评估完整性结果(完整性.rows, 外键.rows.length)
  if (问题 !== undefined) throw new 升级校验错误('必然性', 问题)
}

// 心跳间隔必须明显小于升级页的阶段超时 (见 upgrade-flow.ts 的 校验阶段超时毫秒)
let 校验心跳间隔毫秒 = 3000

/**
 * 校验模式下, 复制数据库, 迁移, 完整性检查都可能很久 (大数据库). 期间定期把心跳时间写进升级日志, 升级页看到心跳在更新就不会把
 * "耗时较长" 误判成自检超时. 心跳写入串行, 停止时等待最后一次写入完成
 */
export function 开始校验心跳(存储: 离线存储, 日志id: string): { 停止: () => Promise<void> } {
  let 最近写入: Promise<unknown> = Promise.resolve()
  let 定时器 = setInterval((): void => {
    最近写入 = 最近写入
      .then(() => 存储.更新升级日志(日志id, (旧) => ({ ...旧, progressAt: Date.now() })))
      .catch((错误: unknown): void => {
        // 日志被清理 (升级页已放弃) 时写不进去, 但不能吞掉
        console.error('写入升级校验心跳失败', 错误)
      })
  }, 校验心跳间隔毫秒)
  return {
    停止: async (): Promise<void> => {
      clearInterval(定时器)
      await 最近写入
    },
  }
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
