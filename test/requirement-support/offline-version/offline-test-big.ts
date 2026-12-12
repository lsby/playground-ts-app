import fs from 'node:fs'
import { z } from 'zod'
import { 等待外壳页文字, 读取外壳页文字 } from './offline-test-app'
import type { 内存采样结果, 持久浏览器 } from './offline-test-browser'
import { type 离线测试引擎, 尝试读取框架库 } from './offline-test-page'

// 大数据库测试的公共部分: 确定的数据, 经维护台写入和只读校验, 以及每项操作的耗时与内存峰值记录

export let 大表名 = 'offline_big'
// 每行载荷: 把 8 位行号重复 1000 次, 共 8000 个字符. 数据只由行号决定, 不用任何随机值
let 每行字符数 = 8000

export function 期望载荷(行号: number): string {
  return String(行号).padStart(8, '0').repeat(1000)
}

export function 建表SQL(): string {
  return `CREATE TABLE IF NOT EXISTS "${大表名}" ("id" INTEGER PRIMARY KEY NOT NULL, "payload" TEXT NOT NULL);`
}

/** 插入行号 [起, 止] 的数据: 载荷由行号确定 (replace(hex(zeroblob(1000)), '00', 8 位行号)) */
export function 批量插入SQL(起: number, 止: number): string {
  return `WITH RECURSIVE c(x) AS (SELECT ${String(起)} UNION ALL SELECT x + 1 FROM c WHERE x < ${String(止)})
INSERT INTO "${大表名}" ("id", "payload") SELECT x, replace(hex(zeroblob(1000)), '00', printf('%08d', x)) FROM c;`
}

export type 大库摘要 = {
  行数: number
  载荷总字符数: number
  行号和: number
  采样载荷一致: boolean
  页数: number
  页大小: number
}

export type 大库期望 = { 行数: number }

export function 计算期望摘要(行数: number): Pick<大库摘要, '行数' | '载荷总字符数' | '行号和' | '采样载荷一致'> {
  return { 行数, 载荷总字符数: 行数 * 每行字符数, 行号和: (行数 * (行数 + 1)) / 2, 采样载荷一致: true }
}

export function 采样行号们(行数: number): number[] {
  return [1, Math.ceil(行数 / 3), Math.ceil(行数 / 2), 行数]
}

export function 摘要SQL(行数: number): string {
  let 采样比较 = 采样行号们(行数)
    .map((行号): string => `(SELECT "payload" = '${期望载荷(行号)}' FROM "${大表名}" WHERE "id" = ${String(行号)})`)
    .join(' AND ')
  return `SELECT count(*) AS n, sum(length("payload")) AS chars, sum("id") AS idsum, (${采样比较}) AS sample_ok, (SELECT page_count FROM pragma_page_count) AS pages, (SELECT page_size FROM pragma_page_size) AS pagesize FROM "${大表名}";`
}

// ---- 维护台和恢复页操作 (与 maintenance-console 流程里的操作一致) ----

export async function 打开恢复页(引擎: 离线测试引擎, 站点根: string): Promise<void> {
  await 引擎.导航(new URL('recovery.html', 站点根).href, { waitUntil: 'domcontentloaded' })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 30_000 })
}

export async function 进入维护台(引擎: 离线测试引擎): Promise<void> {
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10_000 })
  await 引擎.输入(引擎.按角色('textbox'), '我了解风险', { timeout: 10_000 })
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10_000 })
  await 引擎.验证可见(引擎.按角色('heading', { name: '本地维护台', exact: true }), { timeout: 60_000 })
  await 引擎.验证可见(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 60_000 })
}

export async function 退出维护台(引擎: 离线测试引擎): Promise<void> {
  await 引擎.点击(引擎.按角色('button', { name: '退出维护台', exact: true }), { timeout: 10_000 })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 60_000 })
}

/** 写入执行一段 SQL (针对当前槽, 单个事务), 等到出现 "执行成功" 或 "执行失败" */
export async function 维护台写入(引擎: 离线测试引擎, SQL: string, 超时毫秒: number = 600_000): Promise<void> {
  await 引擎.输入(引擎.定位('textarea'), SQL, { timeout: 30_000 })
  await 引擎.点击(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 10_000 })
  let 正文 = await 等待结果(引擎, 超时毫秒)
  if (正文.includes('执行失败') === true) throw new Error(`维护台写入失败: ${正文.slice(0, 500)}`)
}

async function 等待结果(引擎: 离线测试引擎, 超时毫秒: number): Promise<string> {
  let 正文 = ''
  await 引擎.断言
    .poll(
      async (): Promise<boolean> => {
        try {
          正文 = await 读取外壳页文字(引擎)
        } catch {
          return false
        }
        return 正文.includes('执行成功') || 正文.includes('执行失败')
      },
      { timeout: 超时毫秒, message: '维护台没有返回执行结果', intervals: [500] },
    )
    .toBe(true)
  return 正文
}

/** 在维护台里对某个槽做只读校验, 返回摘要. 槽以 id 选择 (下拉里每个选项的 value 就是槽 id) */
export async function 维护台读取摘要(引擎: 离线测试引擎, 槽id: string, 行数: number): Promise<大库摘要> {
  await 引擎.定位('select').first().selectOption({ value: 槽id }, { timeout: 10_000 })
  await 引擎.输入(引擎.定位('textarea'), 摘要SQL(行数), { timeout: 30_000 })
  await 引擎.点击(引擎.按角色('button', { name: '只读执行', exact: true }), { timeout: 10_000 })
  let 正文 = await 等待结果(引擎, 600_000)
  if (正文.includes('执行失败') === true) throw new Error(`只读校验失败: ${正文.slice(0, 500)}`)
  let 单元格们 = await 引擎.定位('table:has(th:text-is("pagesize")) tbody tr').first().locator('td').allInnerTexts()
  let 值们 = z.array(z.string()).length(6).parse(单元格们).map(Number)
  let [n, chars, idsum, 采样, pages, pagesize] = 值们
  return {
    行数: n ?? -1,
    载荷总字符数: chars ?? -1,
    行号和: idsum ?? -1,
    采样载荷一致: 采样 === 1,
    页数: pages ?? -1,
    页大小: pagesize ?? -1,
  }
}

export function 只取校验字段(摘要值: 大库摘要): Pick<大库摘要, '行数' | '载荷总字符数' | '行号和' | '采样载荷一致'> {
  return {
    行数: 摘要值.行数,
    载荷总字符数: 摘要值.载荷总字符数,
    行号和: 摘要值.行号和,
    采样载荷一致: 摘要值.采样载荷一致,
  }
}

// ---- 耗时与内存记录 ----

export type 操作记录 = { 操作: string; 耗时秒: number; 内存峰值MB: number; 基线内存MB: number; 说明: string }

export class 性能记录器 {
  public readonly 记录们: 操作记录[] = []

  public async 测量<T>(
    浏览器: 持久浏览器,
    操作: string,
    执行: () => Promise<T>,
    说明: () => string = (): string => '',
  ): Promise<T> {
    let 采样 = 浏览器.开始内存采样(100)
    let 开始 = Date.now()
    let 结果: T
    let 采样结果: 内存采样结果
    let 结束: number
    try {
      结果 = await 执行()
      结束 = Date.now()
    } catch (错误) {
      try {
        await 采样.停止()
      } catch (采样错误) {
        throw new AggregateError([错误, 采样错误], '操作和内存采样均失败')
      }
      throw 错误
    }
    采样结果 = await 采样.停止()
    this.记录们.push({
      操作,
      耗时秒: Math.round((结束 - 开始) / 100) / 10,
      内存峰值MB: 采样结果.峰值MB,
      基线内存MB: 0,
      说明: 说明(),
    })
    return 结果
  }

  public 表格文本(): string {
    let 行们 = this.记录们.map(
      (项): string =>
        `${项.操作.padEnd(18, ' ')} ${String(项.耗时秒).padStart(7, ' ')} 秒  峰值内存 ${String(项.内存峰值MB).padStart(5, ' ')} MB  ${项.说明}`,
    )
    return ['操作                  耗时      浏览器全部进程内存峰值 (常驻内存 RSS 合计)', ...行们].join('\n')
  }
}

/** 轮询升级日志阶段, 记录每个阶段第一次被看到的时间 (毫秒, 相对开始) */
export async function 记录升级阶段(
  探针引擎: 离线测试引擎,
  停止: { 已停止: boolean },
): Promise<Array<{ 阶段: string; 起始毫秒: number }>> {
  let 开始 = Date.now()
  let 结果: Array<{ 阶段: string; 起始毫秒: number }> = []
  while (停止.已停止 === false) {
    let 库 = await 尝试读取框架库(探针引擎)
    let 阶段 = 库?.升级日志?.stage
    if (阶段 !== undefined && 结果.at(-1)?.阶段 !== 阶段) 结果.push({ 阶段, 起始毫秒: Date.now() - 开始 })
    await new Promise<void>((完成): void => void setTimeout(完成, 150))
  }
  return 结果
}

export { 等待外壳页文字 }

/** 文件头+数据的备份文件检查 (流式读取, 不整份读进内存): 返回头和数据部分的 sha256 */
export async function 校验备份文件(
  路径: string,
): Promise<{ 头: Record<string, unknown>; 数据sha256: string; 数据长度: number; 文件大小: number }> {
  let crypto = await import('node:crypto')
  let 句柄 = fs.openSync(路径, 'r')
  try {
    let 前部 = Buffer.alloc(12)
    fs.readSync(句柄, 前部, 0, 12, 0)
    if (前部.subarray(0, 8).toString('utf8') !== 'OFFBKP01') throw new Error('备份文件魔数不符')
    let 头长度 = 前部.readUInt32BE(8)
    let 头字节 = Buffer.alloc(头长度)
    fs.readSync(句柄, 头字节, 0, 头长度, 12)
    let 头 = z.record(z.string(), z.unknown()).parse(JSON.parse(头字节.toString('utf8')))
    let 数据起点 = 12 + 头长度
    let 文件大小 = fs.fstatSync(句柄).size
    let 摘要 = crypto.createHash('sha256')
    let 块 = Buffer.alloc(8 * 1024 * 1024)
    for (let 位置 = 数据起点; 位置 < 文件大小; ) {
      let 读到 = fs.readSync(句柄, 块, 0, Math.min(块.length, 文件大小 - 位置), 位置)
      摘要.update(块.subarray(0, 读到))
      位置 += 读到
    }
    return { 头, 数据sha256: 摘要.digest('hex'), 数据长度: 文件大小 - 数据起点, 文件大小 }
  } finally {
    fs.closeSync(句柄)
  }
}
