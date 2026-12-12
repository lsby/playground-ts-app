import fs from 'node:fs'
import path from 'node:path'
import { 项目标识 } from '../../../src/app/meta-info'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  进入当前版本,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import {
  只取校验字段,
  大表名,
  建表SQL,
  性能记录器,
  打开恢复页,
  批量插入SQL,
  校验备份文件,
  维护台写入,
  维护台读取摘要,
  计算期望摘要,
  记录升级阶段,
  进入维护台,
  退出维护台,
  type 大库摘要,
} from '../../requirement-support/offline-version/offline-test-big'
import { 创建临时目录, type 持久浏览器 } from '../../requirement-support/offline-version/offline-test-browser'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import { 启动浏览器, 种子密码, 等待升级完成 } from '../../requirement-support/offline-version/offline-test-crash'
import { 提交测试补丁 } from '../../requirement-support/offline-version/offline-test-crash-scenarios'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import { 崩溃钩子服务 } from '../../requirement-support/offline-version/offline-test-hook'
import {
  发起升级,
  发起回退,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

// 大数据库: 约 200MB (每行 8000 字符, 每行占 2 个 4KB 页). 数据只由行号决定
let 行数 = 25_000
let 每批行数 = 2_500
// 慢速复制测试用的小库 (约 24MB, 复制时每 200 次块写入事件延后 1.5 秒)
let 慢速行数 = 3_000
let 库大小下限MB = 190

type 状态 = 离线流程状态 & {
  站点们: { 一点零: string; 一点一: string; 钩子一点零: string; 钩子一点一: string }
  浏览器?: 持久浏览器
  记录: 性能记录器
  槽A?: string
  备份文件?: { 路径: string; 数据sha256: string; 数据长度: number }
  补丁槽?: string
  升级后槽?: string
  导入槽?: string
  摘要们: Map<string, 大库摘要>
  阶段耗时?: Array<{ 阶段: string; 起始毫秒: number }>
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

function 取浏览器(当前状态: 状态): 持久浏览器 {
  return 必需(当前状态.浏览器, '浏览器')
}

/** 在恢复页的维护台里对某个槽做只读校验 (之后退出维护台) */
async function 校验槽(当前状态: 状态, 名称: string, 槽id: string, 校验行数: number = 行数): Promise<大库摘要> {
  let 浏览器 = 取浏览器(当前状态)
  await 打开恢复页(浏览器.引擎, 当前状态.服务.根地址())
  await 进入维护台(浏览器.引擎)
  let 摘要值 = await 维护台读取摘要(浏览器.引擎, 槽id, 校验行数)
  await 退出维护台(浏览器.引擎)
  当前状态.摘要们.set(名称, 摘要值)
  return 摘要值
}

function 提交摘要附件(
  提交附件: Parameters<Parameters<typeof 离线观察<状态>>[1]>[1],
  标题: string,
  摘要值: 大库摘要,
): void {
  核对(提交附件, `${标题}: 数据与写入时一致`, 只取校验字段(摘要值), 计算期望摘要(行数))
}

async function 导出槽到文件(
  当前状态: 状态,
  槽id: string,
  文件名: string,
): Promise<{ 路径: string; 数据sha256: string; 数据长度: number }> {
  let 浏览器 = 取浏览器(当前状态)
  let 引擎 = 浏览器.引擎
  await 打开恢复页(引擎, 当前状态.服务.根地址())
  let 行 = 引擎.定位('tr', { hasText: 槽id.slice(0, 8) })
  let 下载 = 浏览器.页面().waitForEvent('download', { timeout: 600_000 })
  await 引擎.点击(行.getByRole('button', { name: '导出', exact: true }), { timeout: 20_000 })
  let 文件 = await 下载
  let 目录 = 创建临时目录('big-backup')
  let 路径 = path.join(目录, 文件名)
  await 文件.saveAs(路径)
  let 校验 = await 校验备份文件(路径)
  return { 路径, 数据sha256: 校验.数据sha256, 数据长度: 校验.数据长度 }
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 一点零 = await 组装站点({ 版本: '1.0.0' })
    let 一点一 = await 组装站点({ 版本: '1.1.0' })
    // 带崩溃钩子的版本只用来模拟慢设备 (让复制数据库的每次块写入变慢)
    let 钩子一点零 = await 组装站点({ 版本: '1.0.0', 变体: '崩溃钩子' })
    let 钩子一点一 = await 组装站点({ 版本: '1.1.0', 变体: '崩溃钩子' })
    let 服务 = await 静态站点服务.启动(一点零)
    return { 工具, 服务, 站点们: { 一点零, 一点一, 钩子一点零, 钩子一点一 }, 记录: new 性能记录器(), 摘要们: new Map() }
  },
  名称: '大数据库 (约 200MB) 的升级, 回退, 备份和补丁',
  标签们: ['浏览器', '大数据库', '性能'],
  测试思路:
    '安装 1.0.0 后经维护台写入约 200MB 的确定数据 (每行由行号决定), 然后依次: 导出备份, 应用补丁 (复制 200MB 并执行 SQL), 升级到 1.1.0 (复制, 迁移, 逐字节核对), 回退到最初的槽, 导入备份。每一步之后都在维护台里对相关槽做只读校验 (行数, 总字符数, 行号和, 抽样整行比对), 并记录每项耗时与浏览器全部进程的常驻内存峰值, 放进报告。',
  步骤们: [
    离线行为<状态>('安装 1.0.0 并写入约 200MB 的确定数据', async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = await 启动浏览器(创建临时目录('big-profile'), '大数据库', { 带钩子: false, 精简脚本: true })
      当前状态.浏览器 = 浏览器
      let 引擎 = 浏览器.引擎
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址(), { 已注入脚本: true })
      await 重设管理员密码(引擎, 种子密码)
      await 打开恢复页(引擎, 当前状态.服务.根地址())
      当前状态.槽A = 必需((await 读取框架库(引擎)).指针?.slotId, '当前槽')
      await 当前状态.记录.测量(浏览器, '写入数据', async (): Promise<void> => {
        await 进入维护台(引擎)
        await 维护台写入(引擎, 建表SQL())
        for (let 起 = 1; 起 <= 行数; 起 += 每批行数)
          await 维护台写入(引擎, 批量插入SQL(起, Math.min(行数, 起 + 每批行数 - 1)))
        await 退出维护台(引擎)
      })
      提交附件([
        {
          类型: '文本',
          内容: `在维护台的 SQL 面板分 ${Math.ceil(行数 / 每批行数)} 批写入表 ${大表名} 共 ${行数} 行, 每行载荷由行号确定 (8 位行号重复 1000 次)`,
        },
      ])
      return 当前状态
    }),
    离线观察<状态>('确认数据库约 200MB 且数据完整', async (当前状态, 提交附件): Promise<void> => {
      let 摘要值 = await 校验槽(当前状态, '写入后', 必需(当前状态.槽A, '槽A'))
      let 大小MB = (摘要值.页数 * 摘要值.页大小) / 1_048_576
      提交附件([
        { 类型: '文本', 内容: `数据库文件大小 ${大小MB.toFixed(1)} MB (${摘要值.页数} 页 x ${摘要值.页大小} 字节)` },
      ])
      核对(提交附件, '数据库不小于 190MB', 大小MB >= 库大小下限MB, true)
      提交摘要附件(提交附件, '写入后', 摘要值)
    }),
    离线行为<状态>('导出当前槽的备份', async (当前状态): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      let 备份 = await 当前状态.记录.测量(
        浏览器,
        '导出备份',
        (): Promise<{ 路径: string; 数据sha256: string; 数据长度: number }> =>
          导出槽到文件(当前状态, 必需(当前状态.槽A, '槽A'), 'big.offbak'),
      )
      return { ...当前状态, 备份文件: 备份 }
    }),
    离线观察<状态>('确认备份文件完整 (文件头, 长度, sha256)', async (当前状态, 提交附件): Promise<void> => {
      let 备份 = 必需(当前状态.备份文件, '备份文件')
      let 校验 = await 校验备份文件(备份.路径)
      let 大小MB = 校验.文件大小 / 1_048_576
      提交附件([{ 类型: '文本', 内容: `备份文件 ${大小MB.toFixed(1)} MB, 文件头: ${JSON.stringify(校验.头)}` }])
      核对(
        提交附件,
        '文件头记录的 sha256 和长度与实际数据一致',
        { sha256: 校验.头['sha256'], size: 校验.头['size'], 项目: 校验.头['project'], 版本: 校验.头['version'] },
        { sha256: 校验.数据sha256, size: 校验.数据长度, 项目: 项目标识, 版本: '1.0.0' },
      )
    }),
    离线行为<状态>('应用签名补丁 (复制 200MB 并执行 SQL)', async (当前状态): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      await 当前状态.记录.测量(浏览器, '应用补丁', async (): Promise<void> => {
        await 提交测试补丁(浏览器, 当前状态.服务.根地址())
        await 浏览器.引擎.点击(浏览器.引擎.按角色('button', { name: '回到应用', exact: true }), { timeout: 900_000 })
        await 浏览器.引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60_000, waitUntil: 'load' })
      })
      当前状态.补丁槽 = 必需((await 读取框架库(浏览器.引擎)).指针?.slotId, '补丁后的槽')
      return 当前状态
    }),
    离线观察<状态>('确认补丁结果槽里的大数据完整', async (当前状态, 提交附件): Promise<void> => {
      let 库 = await 读取框架库(取浏览器(当前状态).引擎)
      核对(提交附件, '指针在补丁结果槽', 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)?.reason, '补丁结果')
      提交摘要附件(提交附件, '补丁结果槽', await 校验槽(当前状态, '补丁后', 必需(当前状态.补丁槽, '补丁槽')))
    }),
    离线行为<状态>('升级到 1.1.0 (复制, 迁移, 逐字节核对)', async (当前状态, 提交附件): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      当前状态.服务.切换站点(当前状态.站点们.一点一)
      await 进入当前版本(浏览器.引擎, 当前状态.服务.根地址(), '1.0.0')
      let 探针 = await 浏览器.新开页面()
      await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
      let 停止 = { 已停止: false }
      let 阶段任务 = 记录升级阶段(探针.引擎, 停止)
      try {
        await 当前状态.记录.测量(浏览器, '升级', async (): Promise<void> => {
          await 发起升级(浏览器.引擎, 当前状态.服务.根地址(), '1.1.0', false)
          await 等待升级完成(浏览器, '1.1.0')
        })
      } finally {
        停止.已停止 = true
      }
      当前状态.阶段耗时 = await 阶段任务
      await 探针.页面.close()
      提交附件([
        {
          类型: '文本',
          内容: `升级日志各阶段第一次被看到的时间 (毫秒, 相对发起升级):\n${当前状态.阶段耗时.map((项): string => `${项.阶段}: ${项.起始毫秒}`).join('\n')}`,
        },
      ])
      当前状态.升级后槽 = 必需((await 读取框架库(浏览器.引擎)).指针?.slotId, '升级后的槽')
      return 当前状态
    }),
    离线观察<状态>('确认升级成功, 新槽里的大数据完整, 没有残留', async (当前状态, 提交附件): Promise<void> => {
      let 浏览器 = 取浏览器(当前状态)
      let 库 = await 读取框架库(浏览器.引擎)
      核对(
        提交附件,
        '升级后的指针与槽',
        { 版本: 库.指针?.version, 日志: 库.升级日志 === null, 版本们: 库.版本们 },
        { 版本: '1.1.0', 日志: true, 版本们: ['1.0.0', '1.1.0'] },
      )
      let 运行日志 = 库.运行日志们.map((日志): string => `${日志.level} ${日志.source}: ${日志.message}`)
      提交附件([{ 类型: '文本', 内容: `运行日志\n${运行日志.join('\n')}` }], { 并入上一组: true })
      核对(
        提交附件,
        '没有升级失败的日志',
        运行日志.some((行): boolean => 行.includes('升级失败')),
        false,
      )
      提交摘要附件(提交附件, '升级后的新槽', await 校验槽(当前状态, '升级后', 必需(当前状态.升级后槽, '升级后槽')))
    }),
    离线行为<状态>('回退到最初的槽', async (当前状态): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      await 进入当前版本(浏览器.引擎, 当前状态.服务.根地址(), '1.1.0')
      await 当前状态.记录.测量(浏览器, '回退', async (): Promise<void> => {
        await 发起回退(浏览器.引擎, 当前状态.服务.根地址(), 必需(当前状态.槽A, '槽A'))
        await 浏览器.引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 120_000, waitUntil: 'load' })
      })
      return 当前状态
    }),
    离线观察<状态>('确认回退后最初的槽里数据仍完整', async (当前状态, 提交附件): Promise<void> => {
      let 浏览器 = 取浏览器(当前状态)
      核对(提交附件, '回退后的版本', 解析地址中的版本(浏览器.引擎.获得地址()), '1.0.0')
      提交摘要附件(提交附件, '回退后的槽', await 校验槽(当前状态, '回退后', 必需(当前状态.槽A, '槽A')))
    }),
    离线行为<状态>('导入备份 (大文件)', async (当前状态): Promise<状态> => {
      let 浏览器 = 取浏览器(当前状态)
      let 备份 = 必需(当前状态.备份文件, '备份文件')
      await 当前状态.记录.测量(浏览器, '导入备份', async (): Promise<void> => {
        await 打开恢复页(浏览器.引擎, 当前状态.服务.根地址())
        await 浏览器.引擎.定位('input[type="file"][accept=".offbak"]').setInputFiles(备份.路径)
        await 浏览器.引擎.验证可见(浏览器.引擎.定位('main').getByText('导入完成', { exact: false }), {
          timeout: 900_000,
        })
      })
      let 库 = await 读取框架库(浏览器.引擎)
      当前状态.导入槽 = 必需(库.槽们.find((槽): boolean => 槽.reason === '导入备份')?.id, '导入的槽')
      return 当前状态
    }),
    离线观察<状态>('确认导入的槽里数据完整, 再次导出与原备份逐字节一致', async (当前状态, 提交附件): Promise<void> => {
      let 浏览器 = 取浏览器(当前状态)
      let 导入槽 = 必需(当前状态.导入槽, '导入槽')
      提交摘要附件(提交附件, '导入的槽', await 校验槽(当前状态, '导入后', 导入槽))
      let 再次导出 = await 导出槽到文件(当前状态, 导入槽, 'big-reexport.offbak')
      let 备份 = 必需(当前状态.备份文件, '备份文件')
      核对(
        提交附件,
        '导入的槽再次导出的数据与原备份一致 (sha256 和长度)',
        { sha256: 再次导出.数据sha256, 长度: 再次导出.数据长度 },
        { sha256: 备份.数据sha256, 长度: 备份.数据长度 },
      )
      await 浏览器.关闭()
    }),
    离线行为<状态>('模拟慢设备: 复制数据库比阶段超时 (30 秒) 更久时升级', async (当前状态, 提交附件): Promise<状态> => {
      let 钩子 = await 崩溃钩子服务.获得()
      当前状态.服务.切换站点(当前状态.站点们.钩子一点零)
      let 浏览器 = await 启动浏览器(创建临时目录('big-slow'), '慢速复制', { 精简脚本: true })
      当前状态.浏览器 = 浏览器
      let 引擎 = 浏览器.引擎
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址(), { 已注入脚本: true })
      await 重设管理员密码(引擎, 种子密码)
      await 打开恢复页(引擎, 当前状态.服务.根地址())
      await 进入维护台(引擎)
      await 维护台写入(引擎, 建表SQL())
      await 维护台写入(引擎, 批量插入SQL(1, 慢速行数))
      await 退出维护台(引擎)
      // 复制新槽时, 每次上报的块写入事件都被延后 1.5 秒响应 (卡住 Worker 线程): 复制总耗时远超 30 秒
      钩子.重置()
      钩子.设置延迟(/^写入:槽块:[0-9a-f]{14}-slot-/u, 1500)
      当前状态.服务.切换站点(当前状态.站点们.钩子一点一)
      await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
      let 探针 = await 浏览器.新开页面()
      await 探针.页面.goto(`${当前状态.服务.源()}/probe`, { waitUntil: 'domcontentloaded' })
      let 停止 = { 已停止: false }
      let 阶段任务 = 记录升级阶段(探针.引擎, 停止)
      try {
        await 当前状态.记录.测量(浏览器, '升级 (慢速复制)', async (): Promise<void> => {
          await 发起升级(引擎, 当前状态.服务.根地址(), '1.1.0', false)
          await 等待升级完成(浏览器, '1.1.0')
        })
      } finally {
        停止.已停止 = true
        钩子.重置()
      }
      当前状态.阶段耗时 = await 阶段任务
      await 探针.页面.close()
      提交附件([
        {
          类型: '文本',
          内容: `慢速复制的升级日志阶段 (毫秒):\n${当前状态.阶段耗时.map((项): string => `${项.阶段}: ${项.起始毫秒}`).join('\n')}`,
        },
      ])
      return 当前状态
    }),
    离线观察<状态>('确认复制耗时超过阶段超时, 升级仍然成功', async (当前状态, 提交附件): Promise<void> => {
      let 浏览器 = 取浏览器(当前状态)
      let 阶段们 = 必需(当前状态.阶段耗时, '阶段耗时')
      let 起 = (阶段: string): number => 阶段们.find((项): boolean => 项.阶段 === 阶段)?.起始毫秒 ?? -1
      let 复制毫秒 = 起('已备份') - 起('独占中')
      核对(提交附件, '"独占中" 到 "已备份" (复制数据库) 的耗时超过 30 秒', 复制毫秒 > 30_000, true)
      提交附件([{ 类型: '文本', 内容: `复制数据库耗时 ${(复制毫秒 / 1000).toFixed(1)} 秒` }], { 并入上一组: true })
      let 库 = await 读取框架库(浏览器.引擎)
      核对(提交附件, '升级成功', { 版本: 库.指针?.version, 日志: 库.升级日志 === null }, { 版本: '1.1.0', 日志: true })
      核对(
        提交附件,
        '没有升级失败日志',
        库.运行日志们.some((日志): boolean => 日志.message.includes('升级失败')),
        false,
      )
      核对(
        提交附件,
        '新槽数据完整',
        只取校验字段(await 校验槽(当前状态, '慢速升级后', 必需(库.指针?.slotId, '新槽'), 慢速行数)),
        计算期望摘要(慢速行数),
      )
      await 浏览器.关闭()
    }),
    离线观察<状态>(
      '汇总每项操作的耗时和内存峰值',
      async (当前状态, 提交附件): Promise<void> => {
        提交附件([
          {
            类型: '文本',
            内容: `耗时与内存峰值 (数据库约 ${((必需(当前状态.摘要们.get('写入后'), '摘要').页数 * 必需(当前状态.摘要们.get('写入后'), '摘要').页大小) / 1_048_576).toFixed(0)} MB)\n${当前状态.记录.表格文本()}`,
          },
        ])
        提交附件([{ 类型: '文本', 内容: JSON.stringify(当前状态.记录.记录们, null, 2) }], { 并入上一组: true })
        核对(
          提交附件,
          '记录了全部操作',
          当前状态.记录.记录们.map((项): string => 项.操作),
          ['写入数据', '导出备份', '应用补丁', '升级', '回退', '导入备份', '升级 (慢速复制)'],
        )
        for (let 备份 of [当前状态.备份文件])
          if (备份 !== undefined) fs.rmSync(path.dirname(备份.路径), { recursive: true, force: true })
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['大数据库可升级']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“大数据库 (约 200MB) 的升级, 回退, 备份和补丁”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
