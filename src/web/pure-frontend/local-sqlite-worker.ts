/// <reference lib="webworker" />

import { close, initSQLiteCore, query, run } from '@subframe7536/sqlite-wasm'
import { SQLITE_DONE, SQLITE_ROW } from '@subframe7536/sqlite-wasm/constant'
import { useIdbStorage } from '@subframe7536/sqlite-wasm/idb'
import { createOnMessageCallback } from 'kysely-wasqlite-worker'
import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 校验放行阶段 } from '../../model/offline-version/offline-version'
import { 独立数据库路径 } from '../../model/offline-version/standalone-archive'
import { 校验查询参数名 } from '../offline/offline-protocol'
import { 离线存储 } from '../offline/offline-store'
import { 持有校验资源锁 } from '../offline/offline-verify-lifecycle'
import { 导入数据库文件, 读取槽摘要 } from '../offline/sqlite-slot-ops'

async function 按需导入独立包数据库(文件名: string): Promise<void> {
  if (self.name !== '') return
  try {
    await 读取槽摘要(文件名)
    return
  } catch {
    // 本地尚无数据库文件, 继续探测同源是否存在独立导出包的预置数据库
  }
  try {
    let 响应 = await fetch(new URL(独立数据库路径, self.location.origin).href, { cache: 'no-store' })
    if (响应.ok === false) return
    let 缓冲 = await 响应.arrayBuffer()
    if (缓冲.byteLength === 0) return
    await 导入数据库文件(文件名, new Uint8Array(缓冲))
  } catch {
    // 非独立导出包环境或未携带预置数据库时静默忽略, 交由后续流程创建空库
  }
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
    await 按需导入独立包数据库(fileName)
    let 数据库 = await initSQLiteCore(useIdbStorage(fileName, url === undefined ? {} : { url }))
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
