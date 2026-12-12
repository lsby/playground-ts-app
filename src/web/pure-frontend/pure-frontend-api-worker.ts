/// <reference lib="webworker" />

import { 任意接口, 执行已匹配接口, 默认请求附加参数 } from '@lsby/net-core'
import bcrypt from 'bcryptjs'
import { Request, Response } from 'express'
import { sql } from 'kysely'
import { 项目标识 } from '../../app/meta-info'
import { 获得环境变量 } from '../../global/env/env'
import { 全局资源 } from '../../global/global'
import { init } from '../../init/init'
import { 验证密码 } from '../../model/user/user-validation'
import { 设置数据库文件名覆盖, 设置数据库校验日志id } from '../mock/db-dialect-mock'
import { 启动运行日志收集 } from '../offline/offline-runtime-log'
import { 离线存储 } from '../offline/offline-store'
import { 应用浏览器迁移 } from './browser-database'
import { 本地接口列表 } from './local-api-list'
import {
  准备校验槽,
  升级校验错误,
  开始校验心跳,
  标记已迁移,
  校验数据库完整性,
  记录校验失败,
  读取校验日志,
  读取自身版本,
} from './upgrade-verify'
import { 校验Worker生命周期 } from './verify-worker-lifecycle'

declare let self: DedicatedWorkerGlobalScope

// 被启动器管理的版本 (地址在 /v/<版本>/ 下) 才收集运行日志; 普通 Web 与开发模式不做任何事
if (读取自身版本() !== undefined) 启动运行日志收集('Worker', new 离线存储(项目标识))

type 本地API请求 = { id: number; path: string; method: string; headers: Record<string, string>; body: string | null }
type 本地Worker命令 =
  | { id: number; command: 'reset-admin-password'; password: string }
  | { id: number; command: 'reset-database' }
  // 只确保数据库已初始化 (校验模式下会完成复制, 迁移与完整性检查), 供升级校验使用
  | { id: number; command: 'verify-ready' }
type 本地Worker消息 = 本地API请求 | 本地Worker命令
// slotSwitched 为 true 表示当前指针已不是本 Worker 打开的槽, 页面收到后刷新 (见 pure-frontend-client.ts)
type 本地API响应 = { id: number; status: number; body: string; slotSwitched?: true }
let 初始化任务: Promise<void> | undefined
let 生命周期 = new 校验Worker生命周期((): Promise<void> => 全局资源.关闭())
// 本 Worker 打开的数据库槽 (离线版本框架已安装且不是校验模式时才有). 之后每个请求都核对当前指针仍是它
let 已打开槽: { 槽id: string; 版本: string } | undefined
let 切换检查存储: 离线存储 | undefined

// 离线版本框架已安装 (存在当前指针) 时, 按指针指向的数据库槽打开数据库; 否则保持默认行为
async function 应用数据库槽覆盖(存储: 离线存储): Promise<void> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) return
  // 版本与指针不一致 (例如升级提交后仍未刷新的旧页面) 时, 拒绝用错误版本的代码打开数据库
  let 自身版本 = 读取自身版本()
  if (自身版本 !== undefined && 自身版本 !== 指针.version)
    throw new Error(`页面版本 ${自身版本} 与当前版本 ${指针.version} 不一致, 请刷新页面`)
  let 槽 = await 存储.读数据库槽(指针.slotId)
  if (槽 === undefined) throw new Error(`当前指针指向的数据库槽不存在: ${指针.slotId}`)
  设置数据库文件名覆盖(槽.fileName)
  已打开槽 = { 槽id: 指针.slotId, 版本: 指针.version }
}

/**
 * 纵深防御: 每个本地接口请求 (此时调用方持有数据库锁) 核对当前指针指向的仍是本 Worker 打开的槽.
 * 升级, 回退, 补丁切换指针之前都会让页面释放运行锁并终止 Worker, 正常情况下这里永远一致; 不一致说明页面错过了退出通知 (被挂起等),
 * 这时拒绝请求, 由页面刷新到当前版本
 */
async function 槽已被切换(): Promise<boolean> {
  if (已打开槽 === undefined) return false
  切换检查存储 ??= new 离线存储(项目标识)
  let 指针 = await 切换检查存储.读当前指针()
  return 指针 === undefined || 指针.slotId !== 已打开槽.槽id || 指针.version !== 已打开槽.版本
}

function 数据库已切换响应(id: number): 本地API响应 {
  return {
    id,
    status: 500,
    body: JSON.stringify({ status: 'unexpected', data: '本地数据库已切换到其他版本, 请刷新页面' }),
    slotSwitched: true,
  }
}

async function 初始化数据库(): Promise<void> {
  let 存储 = new 离线存储(项目标识)
  let 校验日志: Awaited<ReturnType<typeof 读取校验日志>>
  let 心跳: ReturnType<typeof 开始校验心跳> | undefined
  try {
    校验日志 = await 读取校验日志(存储)
    if (校验日志 !== undefined) {
      await 生命周期.启用(校验日志.id)
      let 当前日志 = await 读取校验日志(存储)
      if (当前日志 === undefined || 当前日志.id !== 校验日志.id) throw new Error('升级校验日志已变化, 无法初始化数据库')
      校验日志 = 当前日志
      设置数据库校验日志id(校验日志.id)
      心跳 = 开始校验心跳(存储, 校验日志.id)
    }
    if (校验日志 === undefined) {
      await 应用数据库槽覆盖(存储)
    } else {
      let 新槽 = await 准备校验槽(存储, 校验日志)
      设置数据库文件名覆盖(新槽.fileName)
    }
    await 应用浏览器迁移(全局资源.获得数据库().获得句柄())
    if (校验日志 !== undefined) {
      await 校验数据库完整性(全局资源.获得数据库().获得句柄())
      await 标记已迁移(存储, 校验日志.id)
    }
    await init()
  } catch (错误) {
    if (校验日志 !== undefined) {
      let 包装 =
        错误 instanceof 升级校验错误
          ? 错误
          : new 升级校验错误('必然性', 错误 instanceof Error ? 错误.message : String(错误))
      await 记录校验失败(存储, 校验日志.id, 包装)
    }
    throw 错误
  } finally {
    await 心跳?.停止()
    存储.关闭()
  }
}

async function 确保已初始化(): Promise<void> {
  // 初始化失败后不重试, 避免校验模式重复复制数据库, 也让后续请求得到同一个明确的错误
  初始化任务 ??= 初始化数据库()
  await 初始化任务
}

self.addEventListener('message', (event: MessageEvent<本地Worker消息>) => {
  let 消息 = event.data
  let 任务 = 生命周期.处理((): Promise<本地API响应> => ('command' in 消息 ? 处理命令(消息) : 处理请求(消息)))
  void 任务.then(
    (响应) => self.postMessage(响应),
    (错误: unknown) => {
      let 错误消息 = 错误 instanceof Error ? 错误.message : String(错误)
      self.postMessage({
        id: 消息.id,
        status: 500,
        body: JSON.stringify({ status: 'unexpected', data: `浏览器本地执行异常: ${错误消息}` }),
      } satisfies 本地API响应)
    },
  )
})

async function 处理命令(命令: 本地Worker命令): Promise<本地API响应> {
  if (命令.command !== 'verify-ready' && (await 槽已被切换()) === true) return 数据库已切换响应(命令.id)
  switch (命令.command) {
    case 'reset-admin-password': {
      await 确保已初始化()
      let 密码错误 = 验证密码(命令.password)
      if (密码错误 !== undefined) return 本地返回(命令.id, 'fail', 密码错误)
      let 管理员 = await 全局资源
        .获得数据库()
        .获得句柄()
        .selectFrom('user')
        .select('id')
        .where('name', '=', 获得环境变量().DEFAULT_SYSTEM_USER)
        .executeTakeFirst()
      if (管理员 === undefined) return 本地返回(命令.id, 'unexpected', '未找到本机管理员账号')
      await 全局资源
        .获得数据库()
        .获得句柄()
        .updateTable('user')
        .set({ pwd: await bcrypt.hash(命令.password, 获得环境变量().BCRYPT_ROUNDS) })
        .where('id', '=', 管理员.id)
        .execute()
      return 本地返回(命令.id, 'success', {})
    }
    case 'verify-ready':
      await 确保已初始化()
      return 本地返回(命令.id, 'success', {})
    case 'reset-database': {
      await 确保已初始化()
      let 数据库 = 全局资源.获得数据库().获得句柄()
      await sql`PRAGMA foreign_keys = OFF`.execute(数据库)
      try {
        let 表结果 = await sql<{ name: string }>`
          SELECT name FROM sqlite_master
          WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations'
        `.execute(数据库)
        for (let 表 of 表结果.rows) await sql.raw(`DELETE FROM "${表.name.replaceAll('"', '""')}"`).execute(数据库)
      } finally {
        await sql`PRAGMA foreign_keys = ON`.execute(数据库)
      }
      await init()
      return 本地返回(命令.id, 'success', {})
    }
  }
}

function 本地返回(id: number, status: 'success' | 'fail' | 'unexpected', data: unknown): 本地API响应 {
  return { id, status: 200, body: JSON.stringify({ status, data }) }
}

async function 处理请求(请求: 本地API请求): Promise<本地API响应> {
  if ((await 槽已被切换()) === true) return 数据库已切换响应(请求.id)
  await 确保已初始化()
  let url = new URL(请求.path, self.location.origin)
  let 匹配接口: 任意接口 | undefined
  for (let 本地接口 of 本地接口列表) {
    if (本地接口.匹配路径(url.pathname) === true && 本地接口.获得方法().toLowerCase() === 请求.method.toLowerCase()) {
      匹配接口 = 本地接口
      break
    }
  }
  if (匹配接口 === undefined)
    return { id: 请求.id, status: 404, body: JSON.stringify({ status: 'fail', data: '浏览器本地未找到对应接口' }) }

  let body: unknown = {}
  if (请求.body !== null && 请求.body !== '') {
    let contentType = Object.entries(请求.headers).find(([名称]) => 名称.toLowerCase() === 'content-type')?.[1] ?? ''
    body = contentType.includes('application/json') ? (JSON.parse(请求.body) as unknown) : 请求.body
  }
  let 头 = { ...请求.headers }
  let reqMock: Record<string, unknown> = {
    body,
    query: Object.fromEntries(url.searchParams.entries()),
    headers: 头,
    method: 请求.method,
    path: url.pathname,
    ip: '127.0.0.1',
  }
  let responseBody: unknown = null
  let responseStatus = 200
  type ResponseMock = {
    status: (code: number) => ResponseMock
    json: (data: unknown) => ResponseMock
    send: (data: unknown) => ResponseMock
    end: () => ResponseMock
    setHeader: () => ResponseMock
  }
  let resMock: ResponseMock = {
    status: (code) => {
      responseStatus = code
      return resMock
    },
    json: (data) => {
      responseBody = data
      return resMock
    },
    send: (data) => {
      responseBody = data
      return resMock
    },
    end: () => resMock,
    setHeader: () => resMock,
  }
  await 执行已匹配接口({
    req: reqMock as unknown as Request,
    res: resMock as unknown as Response,
    目标接口: 匹配接口,
    请求附加参数: { ...默认请求附加参数, log: 全局资源.获得日志().extend(url.pathname), 请求id: String(请求.id) },
  })
  return { id: 请求.id, status: responseStatus, body: JSON.stringify(responseBody) }
}
