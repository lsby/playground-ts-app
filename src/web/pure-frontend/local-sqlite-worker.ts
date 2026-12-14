/// <reference lib="webworker" />

import { close, initSQLiteCore, query, run } from '@subframe7536/sqlite-wasm'
import { SQLITE_DONE, SQLITE_ROW } from '@subframe7536/sqlite-wasm/constant'
import { useIdbStorage } from '@subframe7536/sqlite-wasm/idb'
import { createOnMessageCallback } from 'kysely-wasqlite-worker'
import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 校验放行阶段 } from '../../model/offline-version/offline-version'
import {
  独立元数据,
  独立元数据模式,
  独立元数据路径,
  独立数据库路径,
} from '../../model/offline-version/standalone-archive'
import { 校验查询参数名 } from '../offline/offline-protocol'
import { 删除槽数据库 } from '../offline/offline-slot-file'
import { 离线存储 } from '../offline/offline-store'
import { 持有校验资源锁 } from '../offline/offline-verify-lifecycle'
import { 导入数据库文件, 检查数据库文件存在 } from '../offline/sqlite-slot-ops'

async function 生成短实例文件名(原文件名: string, 实例Id: string): Promise<string> {
  let 摘要 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${原文件名}:${实例Id}`))
  let 十六进制 = Array.from(new Uint8Array(摘要))
    .slice(0, 8)
    .map((字节): string => 字节.toString(16).padStart(2, '0'))
    .join('')
  // SQLite IndexedDB VFS 的 mxPathname 上限为 64 字节; 固定 19 字节 (加 .db 后 22 字节) 避免超限
  return `sa-${十六进制}`
}

async function 读取独立包元数据(): Promise<独立元数据 | undefined> {
  if (self.name !== '') return undefined
  let 响应: Response
  try {
    响应 = await fetch(new URL(独立元数据路径, self.location.origin).href, { cache: 'no-store' })
  } catch {
    return undefined
  }
  if (响应.ok === false) return undefined
  let 内容类型 = (响应.headers.get('content-type') ?? '').toLowerCase()
  if (内容类型.includes('application/json') === false) return undefined
  return 独立元数据模式.parse(await 响应.json())
}

async function 准备独立包数据库(文件名: string): Promise<string> {
  let 元数据 = await 读取独立包元数据()
  if (元数据 === undefined) return 文件名

  let 实例文件名 = await 生成短实例文件名(文件名, 元数据.instanceId)
  if (元数据.hasDatabase === false) return 实例文件名

  await navigator.locks.request(`standalone-db-init:${实例文件名}`, { mode: 'exclusive' }, async () => {
    // 全部存在性检查与导入均在独占锁内完成, 防止多标签页在导入/回读窗口期内读到半成品库
    if ((await 检查数据库文件存在(实例文件名)) === true) return

    let 响应 = await fetch(new URL(独立数据库路径, self.location.origin).href, { cache: 'no-store' })
    if (响应.ok === false) {
      throw new Error(`拉取独立包预置数据库失败 (HTTP ${String(响应.status)})`)
    }
    let 缓冲 = await 响应.arrayBuffer()
    if (缓冲.byteLength === 0) {
      throw new Error('独立包预置数据库为空文件')
    }
    try {
      await 导入数据库文件(实例文件名, new Uint8Array(缓冲))
    } catch (错误) {
      // 导入失败时清理可能残留的半成品数据库文件, 避免下次启动误判已导入而跳过预置数据
      try {
        await 删除槽数据库(实例文件名)
      } catch (清理错误) {
        console.error('清理失败的独立包数据库残留失败', 清理错误)
      }
      throw 错误
    }
  })
  return 实例文件名
}

async function 持有数据库校验锁(文件名: string): Promise<void> {
  if (self.name === '') return
  let 名称前缀 = `${校验查询参数名}:`
  if (self.name.startsWith(名称前缀) === false) throw new Error('SQLite Worker 名称无效')
  let 日志id = self.name.slice(名称前缀.length)
  if (日志id === '') throw new Error('SQLite Worker 校验日志 id 不能为空')
  // 锁持续持有到线程终止; 驱动先等待 SQLite close 完成, 再终止线程。
  await 持有校验资源锁(日志id)
  let 存储 = new 离线存储(项目标识)
  try {
    let 日志 = await 存储.读升级日志()
    if (
      日志 === undefined ||
      日志.id !== 日志id ||
      日志.failure !== null ||
      校验放行阶段.includes(日志.stage) === false ||
      日志.stagingSlot?.fileName !== 文件名
    )
      throw new Error('SQLite Worker 校验日志已失效, 拒绝打开数据库')
  } finally {
    存储.关闭()
  }
}

createOnMessageCallback(
  async ({ fileName, url }) => {
    await 持有数据库校验锁(fileName)
    let 实际文件名 = await 准备独立包数据库(fileName)
    let 数据库 = await initSQLiteCore(useIdbStorage(实际文件名, url === undefined ? {} : { url }))
    try {
      await run(数据库, 'PRAGMA foreign_keys = ON')
      z.array(z.object({ foreign_keys: z.literal(1) }).strict())
        .length(1)
        .parse(await query(数据库, 'PRAGMA foreign_keys'))
      return 数据库
    } catch (错误) {
      await close(数据库)
      throw 错误
    }
  },
  async (executor, request): Promise<unknown> => {
    if (request.type !== 'execute-script') throw new Error(`不支持的 SQLite Worker 请求: ${request.type}`)
    let SQL = z.string().parse(request.payload)
    for await (let statement of executor.db.sqlite.statements(executor.db.pointer, SQL)) {
      let 结果 = await executor.db.sqlite.step(statement)
      while (结果 === SQLITE_ROW) 结果 = await executor.db.sqlite.step(statement)
      if (结果 !== SQLITE_DONE) throw new Error(`SQLite 脚本执行失败，状态码: ${结果}`)
    }
    return null
  },
)
