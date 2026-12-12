import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 登录令牌代数存储键, 登录令牌存储键 } from '../../../src/web/global/manager/api-token-key'
import { 编码备份 } from '../../../src/web/offline/offline-backup'
import { 升级频道名, 运行锁名 } from '../../../src/web/offline/offline-protocol'
import { 创建临时目录, type 持久浏览器 } from './offline-test-browser'
import { 在页面求值, type 离线测试引擎 } from './offline-test-page'

// 加固流程 (hardening.ts) 的页面与文件辅助. 页面里的脚本用字符串书写, 原因见 offline-test-page.ts

let 框架库名 = `${项目标识}-offline`

export type 令牌状态 = { 有令牌: boolean; 代数: string | null }

export async function 读取令牌状态(引擎: 离线测试引擎): Promise<令牌状态> {
  return await 在页面求值(
    引擎,
    `(_元素, 键们) => ({ 有令牌: localStorage.getItem(键们.令牌) !== null, 代数: localStorage.getItem(键们.代数) })`,
    z.object({ 有令牌: z.boolean(), 代数: z.string().nullable() }).strict(),
    { 令牌: 登录令牌存储键, 代数: 登录令牌代数存储键 },
  )
}

export type 指针快照 = { version: string; slotId: string; switchedAt: number }

/** 读当前指针 (含 switchedAt). 页面需要和框架库同源 (作用域内页面或作用域之外的 /probe 都可以) */
export async function 读取当前指针(引擎: 离线测试引擎): Promise<指针快照> {
  return await 在页面求值(
    引擎,
    `async (_元素, 库名) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 值 = await new Promise((完成, 失败) => {
        let 取 = 库.transaction('kv', 'readonly').objectStore('kv').get('current')
        取.onsuccess = () => 完成(取.result)
        取.onerror = () => 失败(取.error)
      })
      库.close()
      return 值
    }`,
    z.object({ version: z.string(), slotId: z.string(), switchedAt: z.number() }).strict(),
    框架库名,
  )
}

/** 在框架库里写一条记录 (kv 的键值, 或 slots 的记录). 模拟 "指针已切换" 等直接改存储的场景 */
export async function 写框架库记录(
  引擎: 离线测试引擎,
  记录: { 表: 'kv'; 键: string; 值: unknown } | { 表: 'slots'; 值: unknown },
): Promise<void> {
  await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 事务 = 库.transaction(参数.记录.表, 'readwrite')
      if (参数.记录.表 === 'kv') 事务.objectStore('kv').put(参数.记录.值, 参数.记录.键)
      else 事务.objectStore('slots').put(参数.记录.值)
      await new Promise((完成, 失败) => {
        事务.oncomplete = () => 完成(true)
        事务.onerror = () => 失败(事务.error)
        事务.onabort = () => 失败(事务.error)
      })
      库.close()
      return true
    }`,
    z.literal(true),
    { 库名: 框架库名, 记录 },
  )
}

export async function 删除框架库槽记录(引擎: 离线测试引擎, 槽id: string): Promise<void> {
  await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 事务 = 库.transaction('slots', 'readwrite')
      事务.objectStore('slots').delete(参数.槽id)
      await new Promise((完成, 失败) => {
        事务.oncomplete = () => 完成(true)
        事务.onerror = () => 失败(事务.error)
      })
      库.close()
      return true
    }`,
    z.literal(true),
    { 库名: 框架库名, 槽id },
  )
}

/** 往升级频道广播一条消息 (与升级页, 回退页发出的一样), 用来让页面里的运行锁逻辑做出反应 */
export async function 广播升级频道消息(引擎: 离线测试引擎, 消息: Record<string, unknown>): Promise<void> {
  await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      let 频道 = new BroadcastChannel(参数.频道名)
      频道.postMessage(参数.消息)
      // 给消息一点投递时间再关
      await new Promise((完成) => setTimeout(完成, 100))
      频道.close()
      return true
    }`,
    z.literal(true),
    { 频道名: 升级频道名, 消息 },
  )
}

/** 当前被持有的共享运行锁数 (整个源范围内, 即所有业务标签页) */
/**
 * 像升级页那样在探针页申请运行锁的 exclusive 模式 (不等待取得). 页面放锁后重新排队会排在它后面,
 * 共享锁数保持为 0, 避免页面在没有独占请求时立刻重新取得锁、轮询错过放锁瞬间
 */
export async function 探针申请独占运行锁(引擎: 离线测试引擎): Promise<void> {
  await 在页面求值(
    引擎,
    `(_元素, 锁名) => {
      void navigator.locks.request(锁名, { mode: 'exclusive' }, () => new Promise((完成) => { window.__探针独占释放 = 完成 }))
      return true
    }`,
    z.literal(true),
    运行锁名,
  )
}

/** 放掉 探针申请独占运行锁 取得的独占锁 */
export async function 探针释放独占运行锁(引擎: 离线测试引擎): Promise<void> {
  await 在页面求值(
    引擎,
    `() => {
      let 释放 = window.__探针独占释放
      if (typeof 释放 !== 'function') throw new Error('探针没有持有独占运行锁')
      释放()
      window.__探针独占释放 = undefined
      return true
    }`,
    z.literal(true),
  )
}

export async function 读取共享运行锁数(引擎: 离线测试引擎): Promise<number> {
  return await 在页面求值(
    引擎,
    `async (_元素, 锁名) => (await navigator.locks.query()).held.filter((项) => 项.name === 锁名 && 项.mode === 'shared').length`,
    z.number(),
    运行锁名,
  )
}

/** 读某个版本的 html 页面引用的业务脚本 (入口页自己的那一个, 文件名形如 login.<hash>.js): 返回相对版本目录的路径和文本内容 */
export function 读取页面入口脚本(
  站点目录: string,
  版本: string,
  页面文件: string,
  脚本名前缀: string,
): { 路径: string; 内容: string } {
  let 版本目录路径 = path.join(站点目录, 'v', 版本)
  let html = fs.readFileSync(path.join(版本目录路径, 页面文件), 'utf8')
  let 命中 = [...html.matchAll(/\ssrc=["']?([^\s"'>]+)/gu)]
    .map((匹配): string => new URL(匹配[1] ?? '', `http://x/${页面文件}`).pathname.split(`/v/${版本}/`).pop() ?? '')
    .filter((路径): boolean => path.basename(路径).startsWith(`${脚本名前缀}.`) && 路径.endsWith('.js'))
  if (命中.length !== 1 || 命中[0] === undefined)
    throw new Error(`${页面文件} 里找不到唯一的入口脚本 ${脚本名前缀}.*.js: ${命中.join(', ')}`)
  return { 路径: 命中[0], 内容: fs.readFileSync(path.join(版本目录路径, 命中[0]), 'utf8') }
}

/**
 * 替换某个版本缓存里的一个文件内容 (缓存名取版本登记里的 cacheName). 用来把业务脚本换成永不结束的模块,
 * 让页面卡在 "HTML 已加载, 业务脚本没有启动" 的状态; 之后用原内容替换回来
 */
export async function 替换缓存里的版本文件(
  引擎: 离线测试引擎,
  版本: string,
  路径: string,
  内容: string,
): Promise<void> {
  await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 登记 = await new Promise((完成, 失败) => {
        let 取 = 库.transaction('versions', 'readonly').objectStore('versions').get(参数.版本)
        取.onsuccess = () => 完成(取.result)
        取.onerror = () => 失败(取.error)
      })
      库.close()
      let 缓存 = await caches.open(登记.cacheName)
      let 命中 = (await 缓存.keys()).filter((请求) => new URL(请求.url).pathname.endsWith('/v/' + 参数.版本 + '/' + 参数.路径))
      if (命中.length !== 1) throw new Error('缓存里找不到唯一的 ' + 参数.路径 + ': ' + 命中.length)
      await 缓存.put(命中[0], new Response(参数.内容, { status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } }))
      return true
    }`,
    z.literal(true),
    { 库名: 框架库名, 版本, 路径, 内容 },
  )
}

export type 备份迁移 = { name: string; checksum: string }

/**
 * 在 Node 里构造一份备份文件: 一个只有 _prisma_migrations 表的 SQLite 数据库 (用 node:sqlite 生成, 不需要浏览器),
 * 迁移记录照给定的列表写入, 备份头里的迁移名与它一致. 用来构造 "名称合法但不在目标版本迁移链里" 的备份
 */
export async function 构造备份文件(版本: string, 迁移们: 备份迁移[]): Promise<Buffer> {
  let 目录 = 创建临时目录('backup-src')
  let 文件 = path.join(目录, 'backup.db')
  let 库 = new DatabaseSync(文件)
  try {
    库.exec(`CREATE TABLE "_prisma_migrations" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "checksum" TEXT NOT NULL,
      "finished_at" DATETIME,
      "migration_name" TEXT NOT NULL,
      "logs" TEXT,
      "rolled_back_at" DATETIME,
      "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
      "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
    );`)
    let 插入 = 库.prepare(
      'INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count") VALUES (?, ?, ?, ?, ?, 1)',
    )
    迁移们.forEach((迁移, 序号): void => {
      插入.run(`test-${String(序号)}`, 迁移.checksum, 1_700_000_000_000 + 序号, 迁移.name, 1_700_000_000_000 + 序号)
    })
  } finally {
    库.close()
  }
  let 字节 = fs.readFileSync(文件)
  let 内容 = await 编码备份(
    项目标识,
    版本,
    迁移们.map((迁移) => 迁移.name),
    Uint8Array.from(字节),
  )
  return Buffer.from(await 内容.arrayBuffer())
}

/** 轮询等待条件成立. 条件里抛出的错误 (页面正在跳转或刷新, 读不到) 当作还没好 */
export async function 等待条件(说明: string, 条件: () => Promise<boolean>, 超时毫秒: number = 30_000): Promise<void> {
  let 截止 = Date.now() + 超时毫秒
  for (;;) {
    let 结果 = false
    try {
      结果 = await 条件()
    } catch {
      // 页面正在跳转或刷新, 读不到就当作还没好
    }
    if (结果 === true) return
    if (Date.now() > 截止) throw new Error(`等待超时: ${说明}`)
    await new Promise<void>((完成): void => void setTimeout(完成, 200))
  }
}

export async function 打开恢复页(浏览器: 持久浏览器, 根: string): Promise<void> {
  let 引擎 = 浏览器.引擎
  await 引擎.导航(new URL('recovery.html', 根).href, { waitUntil: 'domcontentloaded' })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 20_000 })
}
