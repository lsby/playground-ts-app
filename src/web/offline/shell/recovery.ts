import { 项目标识 } from '../../../app/meta-info'
import { 备份文件扩展名 } from '../../../model/offline-version/offline-version'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 记录维护操作 } from '../offline-maintenance-log'
import {
  列出版本与槽,
  删除计划,
  执行删除,
  槽条目,
  清理孤立槽文件,
  版本与槽列表,
  版本条目,
  规划一键清理,
  规划删除槽,
  规划删除版本,
} from '../offline-manage'
import { 回退意图存储键, 回退意图模式 } from '../offline-protocol'
import { 启动运行日志收集 } from '../offline-runtime-log'
import { 离线存储 } from '../offline-store'
import { 失败结果转错误, 持有版本操作锁, 是被其他页面挡住, 版本操作被占用提示 } from '../offline-version-op'
import { 导入备份, 导出备份 } from './backup-flow'
import { 显示维护台警告 } from './maintenance-console'
import { 升级为最新版本, 彻底重置离线应用, 重置当前版本 } from './recovery-actions'
import { 创建维护分区 } from './recovery-maintenance-ui'
import { 运行回退 } from './rollback-flow'
import { 下载文件, 创建分区, 创建危险按钮, 创建按钮, 创建次要按钮, 创建段落, 创建表格, 创建页面容器 } from './shell-ui'

// 外壳恢复页: 独立于任何业务版本, 业务版本坏了也能回退, 导出备份, 清理空间.
// 恢复页本身不持有运行锁. 所有会改动版本和槽的操作都先拿版本操作锁

let 存储 = new 离线存储(项目标识)
let 作用域 = new URL('.', location.href).href
let 容器 = 创建页面容器('恢复页')
let 消息区 = 创建元素('div', { style: { marginBottom: 'var(--间距-4)', whiteSpace: 'pre-wrap' } })
let 内容区 = 创建元素('div')
// 维护台独占整个页面: 进入时隐藏恢复页的其他内容
let 维护台宿主 = 创建元素('div', { style: { display: 'none' } })
let 忙碌 = false

function 格式化时间(毫秒: number): string {
  return new Date(毫秒).toLocaleString()
}

function 简写标识(标识: string): string {
  return 标识.slice(0, 8)
}

function 显示消息(文字: string, 出错: boolean, 操作按钮: HTMLElement[] = []): void {
  消息区.replaceChildren(
    创建元素('p', {
      textContent: 文字,
      style: { margin: '0 0 var(--间距-2)', color: 出错 ? 'var(--错误前景)' : 'var(--成功前景)' },
    }),
    ...操作按钮,
  )
}

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

/** 运行一次会改动状态的操作: 期间禁用全部按钮, 结束后刷新列表. 任务返回要显示的成功消息, 抛出则显示错误 */
async function 运行操作(名称: string, 任务: () => Promise<string | undefined>): Promise<void> {
  if (忙碌 === true) return
  忙碌 = true
  内容区.style.pointerEvents = 'none'
  内容区.style.opacity = '0.6'
  显示消息(`正在${名称}, 请勿关闭本页面...`, false)
  try {
    let 成功消息 = await 任务()
    if (成功消息 !== undefined) 显示消息(成功消息, false)
  } catch (错误) {
    // 被其他标签页挡住的操作不需要重新选文件或重新确认: 用同一个任务再执行一次即可
    显示消息(
      `${名称}失败: ${取说明(错误)}`,
      true,
      是被其他页面挡住(错误) ? [创建按钮('重试', () => void 运行操作(名称, 任务))] : [],
    )
  } finally {
    忙碌 = false
    内容区.style.pointerEvents = ''
    内容区.style.opacity = ''
    await 渲染().catch((错误: unknown) => 显示消息(`刷新列表失败: ${取说明(错误)}`, true))
  }
}

async function 在版本操作锁内<T>(任务: () => Promise<T>): Promise<T> {
  let 锁结果 = await 持有版本操作锁(任务)
  if (锁结果.被占用 === true) throw new Error(版本操作被占用提示)
  return 锁结果.值
}

async function 执行删除计划(描述: string, 计划: 删除计划, 同时收走孤立文件: boolean): Promise<string> {
  let 孤立数量 = 0
  await 在版本操作锁内(async (): Promise<void> => {
    await 执行删除(存储, 计划)
    if (同时收走孤立文件 === true) 孤立数量 = await 清理孤立槽文件(存储, 项目标识)
  })
  await 记录维护操作(
    存储,
    '删除版本与槽',
    `${描述}: 版本 [${计划.版本.join(', ')}], 数据库槽 ${计划.槽id.length} 个, 估算腾出 ${格式化文件大小(计划.可腾出字节)}`,
    true,
  )
  return `${描述}完成, 估算腾出 ${格式化文件大小(计划.可腾出字节)}${孤立数量 === 0 ? '' : `, 另清理了 ${孤立数量} 个没有记录的残留数据库文件`}`
}

function 回退到槽(槽: 槽条目): void {
  let 确认 = confirm(
    `回退到数据库槽 ${简写标识(槽.槽.id)} (版本 ${槽.槽.version}, 创建于 ${格式化时间(槽.槽.createdAt)}, 用途: ${槽.槽.reason}).\n\n` +
      '1. 回退后的数据就是这个槽保存时的样子, 之后写入的新数据不会带回去.\n' +
      '2. 当前使用的数据库槽会原样保留, 之后可以再切回来.\n' +
      '3. 切换后需要重新登录.\n\n是否继续?',
  )
  if (确认 === false) return
  void 运行操作('回退', () => 执行回退(槽.槽.id))
}

async function 执行回退(槽id: string): Promise<string | undefined> {
  let 结果 = await 运行回退(槽id)
  switch (结果.结果) {
    case '成功':
      显示消息('回退完成, 正在跳转...', false)
      location.replace(作用域)
      return undefined
    case '被占用':
    case '拒绝':
    case '失败':
      throw 失败结果转错误(结果)
  }
}

function 删除版本(条目: 版本条目, 保留槽: boolean): void {
  let 计划 = 规划删除版本(列表缓存(), 条目.登记.version, 保留槽)
  let 说明 = 保留槽
    ? `只删除版本 ${条目.登记.version} 的版本包, 保留它绑定的 ${条目.绑定槽id.length} 个数据库槽. 这些槽之后只能导出, 不能切换.`
    : `删除版本 ${条目.登记.version}, 并连同它绑定的 ${条目.绑定槽id.length} 个数据库槽一起删除.`
  if (confirm(`${说明}\n预计腾出 ${格式化文件大小(计划.可腾出字节)}. 删除后无法恢复, 是否继续?`) === false) return
  void 运行操作('删除版本', () =>
    执行删除计划(`删除版本 ${条目.登记.version}${保留槽 ? ' (保留槽)' : ''}`, 计划, false),
  )
}

function 删除槽(槽: 槽条目): void {
  let 计划 = 规划删除槽(列表缓存(), 槽.槽.id)
  if (
    confirm(
      `删除数据库槽 ${简写标识(槽.槽.id)} (版本 ${槽.槽.version}, ${格式化文件大小(槽.大小)}). 删除后无法恢复, 是否继续?`,
    ) === false
  )
    return
  void 运行操作('删除数据库槽', () => 执行删除计划(`删除数据库槽 ${简写标识(槽.槽.id)}`, 计划, false))
}

function 一键清理(): void {
  let 计划 = 规划一键清理(列表缓存())
  if (计划.版本.length === 0 && 计划.槽id.length === 0) {
    显示消息('没有可清理的内容: 除了当前使用的版本和数据库槽, 没有其他东西了.', false)
    return
  }
  if (
    confirm(
      `将删除 ${计划.版本.length} 个非当前版本和 ${计划.槽id.length} 个非当前数据库槽, 预计腾出 ${格式化文件大小(计划.可腾出字节)}.\n` +
        '当前使用的版本和数据库槽不会删除. 这会让你失去回退和备份的机会, 且无法恢复.\n\n是否继续?',
    ) === false
  )
    return
  if (confirm('再确认一次: 真的要清理所有历史版本和数据库槽吗?') === false) return
  void 运行操作('一键清理', () => 执行删除计划('一键清理', 计划, true))
}

function 导出槽(槽: 槽条目): void {
  void 运行操作('导出备份', async (): Promise<string> => {
    let 结果 = await 导出备份(槽.槽.id)
    switch (结果.结果) {
      case '成功': {
        下载文件(结果.内容, 结果.文件名)
        await 记录维护操作(存储, '导出备份', `数据库槽 ${槽.槽.id} (版本 ${槽.槽.version}) -> ${结果.文件名}`, true)
        return `已导出 ${结果.文件名} (${格式化文件大小(结果.内容.size)}), 请妥善保存`
      }
      case '被占用':
      case '失败':
        throw 失败结果转错误(结果)
    }
  })
}

function 选择备份文件(文件: File): void {
  void 运行操作('导入备份', async (): Promise<undefined> => {
    let 结果 = await 导入备份(await 文件.arrayBuffer())
    switch (结果.结果) {
      case '成功': {
        let 新槽id = 结果.新槽id
        await 记录维护操作(存储, '导入备份', `${文件.name} -> 新数据库槽 ${新槽id} (版本 ${结果.版本})`, true)
        显示消息(
          `导入完成: 新数据库槽 ${简写标识(新槽id)} (版本 ${结果.版本}, ${格式化文件大小(结果.文件大小)}). 没有覆盖任何现有数据. 可以立即切换过去.`,
          false,
          [创建按钮('立即切换到导入的数据库', () => 回退到槽ById(新槽id))],
        )
        return undefined
      }
      case '被占用':
      case '拒绝':
      case '失败':
        throw 失败结果转错误(结果)
    }
  })
}

function 回退到槽ById(槽id: string): void {
  let 条目 = 列表缓存().槽.find((项) => 项.槽.id === 槽id)
  if (条目 === undefined) {
    显示消息('数据库槽已不存在, 请刷新页面', true)
    return
  }
  回退到槽(条目)
}

let 最近列表: 版本与槽列表 | undefined
function 列表缓存(): 版本与槽列表 {
  if (最近列表 === undefined) throw new Error('列表尚未加载')
  return 最近列表
}

function 创建版本表(列表: 版本与槽列表): HTMLElement {
  return 创建表格(
    ['版本', '状态', '大小', '安装时间', '绑定槽', '数据库迁移', '操作'],
    列表.版本.map((条目): Array<string | HTMLElement> => {
      let 状态 = 条目.是当前 ? '当前使用' : 条目.绑定槽id.length === 0 ? '未使用' : '历史版本'
      let 操作: HTMLElement[] = []
      if (条目.是当前 === false) {
        操作.push(创建危险按钮('删除版本和槽', () => 删除版本(条目, false)))
        if (条目.绑定槽id.length !== 0) 操作.push(创建次要按钮('只删版本保留槽', () => 删除版本(条目, true)))
      }
      return [
        条目.登记.version,
        状态,
        格式化文件大小(条目.大小),
        格式化时间(条目.登记.installedAt),
        String(条目.绑定槽id.length),
        条目.登记.manifest.latestMigration,
        创建元素('div', { children: 操作, style: { display: 'flex', gap: 'var(--间距-2)' } }),
      ]
    }),
  )
}

function 创建槽表(列表: 版本与槽列表): HTMLElement {
  return 创建表格(
    ['标识', '绑定版本', '状态', '用途', '大小', '创建时间', '操作'],
    列表.槽.map((条目): Array<string | HTMLElement> => {
      let 操作: HTMLElement[] = []
      if (条目.是当前 === false && 条目.版本已登记 === true) 操作.push(创建按钮('回退到此槽', () => 回退到槽(条目)))
      操作.push(创建次要按钮('导出', () => 导出槽(条目)))
      if (条目.是当前 === false) 操作.push(创建危险按钮('删除', () => 删除槽(条目)))
      return [
        简写标识(条目.槽.id),
        条目.版本已登记 ? 条目.槽.version : `${条目.槽.version} (版本已删除, 只能导出)`,
        条目.是当前 ? '当前使用' : '',
        条目.槽.reason,
        格式化文件大小(条目.大小),
        格式化时间(条目.槽.createdAt),
        创建元素('div', { children: 操作, style: { display: 'flex', gap: 'var(--间距-2)' } }),
      ]
    }),
  )
}

async function 读取存储占用文字(): Promise<string> {
  let 估算 = await navigator.storage.estimate()
  let 持久 = await navigator.storage.persisted()
  if (估算.usage === undefined || 估算.quota === undefined) return '浏览器无法估算存储占用'
  return `已用 ${格式化文件大小(估算.usage)} / 配额 ${格式化文件大小(估算.quota)}, 持久存储: ${持久 ? '已授予' : '未授予 (浏览器可能在空间紧张时清除数据, 请定期导出备份)'}`
}

function 申请持久存储(): void {
  void 运行操作('申请持久存储', async (): Promise<string> => {
    let 结果 = await navigator.storage.persist()
    return 结果 ? '已授予持久存储' : '浏览器没有授予持久存储, 请定期导出备份'
  })
}

async function 渲染(): Promise<void> {
  let [列表, 日志列表, 协议版本, 存储文字] = await Promise.all([
    列出版本与槽(存储),
    存储.读最近运行日志(50),
    存储.读启动器协议版本(),
    读取存储占用文字(),
  ])
  最近列表 = 列表
  let 文件选择 = 创建元素('input', {
    type: 'file',
    accept: 备份文件扩展名,
    onchange: (): void => {
      let 文件 = 文件选择.files?.[0]
      文件选择.value = ''
      if (文件 !== undefined) 选择备份文件(文件)
    },
  })
  内容区.replaceChildren(
    创建元素('a', {
      href: 作用域,
      textContent: '回到当前版本',
      style: { display: 'inline-block', marginBottom: 'var(--间距-4)', color: 'var(--主色调)' },
    }),
    创建分区('当前指针', [
      创建段落(
        列表.当前指针 === undefined
          ? '尚未安装任何版本'
          : `版本 ${列表.当前指针.version}, 数据库槽 ${列表.当前指针.slotId}, 切换于 ${格式化时间(列表.当前指针.switchedAt)}`,
      ),
      创建段落(`启动器协议版本: ${协议版本 ?? '未记录'}`, true),
    ]),
    创建分区('在线修复与彻底重置', [
      创建段落(
        '升级为最新版本: 检查服务器最新版本并跳转升级页. 重置当前版本: 仅当当前版本等于服务器最新版时, 从服务器重新同步程序文件(不动数据库). 彻底重置: 清空所有本地版本、数据库与启动器注册, 刷新后从头开始.',
        true,
      ),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [
          创建按钮('升级为最新版本', () => void 运行操作('检查并升级到最新版本', () => 升级为最新版本(作用域, 存储))),
          创建次要按钮(
            '重置当前版本',
            () => void 运行操作('重置当前版本', () => 重置当前版本(作用域, 存储, (文字) => 显示消息(文字, false))),
          ),
          创建危险按钮('彻底重置', () => void 运行操作('彻底重置', () => 彻底重置离线应用(作用域, 存储))),
        ],
      }),
    ]),
    创建分区('已登记版本', [创建版本表(列表)]),
    创建分区('数据库槽', [
      创建段落('回退只切换到一个已有的数据库槽, 当前槽原样保留. 数据是该槽保存时的样子, 切换后需要重新登录.', true),
      创建槽表(列表),
    ]),
    创建分区('外部备份', [
      创建段落('导出: 在上方槽列表中点击 "导出". 导入: 选择备份文件, 只会新增一个数据库槽, 不覆盖任何现有数据.', true),
      文件选择,
    ]),
    创建分区('清理与存储', [
      创建段落(存储文字),
      创建元素('div', {
        style: { display: 'flex', gap: 'var(--间距-2)', flexWrap: 'wrap' },
        children: [创建次要按钮('申请持久存储', 申请持久存储), 创建危险按钮('一键清理所有非当前版本和槽', 一键清理)],
      }),
    ]),
    ...创建维护分区({ 存储, 作用域, 运行操作, 显示消息, 进入维护台 }),
    创建分区('最近运行日志', [
      创建表格(
        ['时间', '级别', '来源', '内容'],
        日志列表.map((日志) => [格式化时间(日志.at), 日志.level, 日志.source, 日志.message]),
      ),
    ]),
  )
}

/** 业务页面发起回退时写入的一次性意图. 读取一次就删除; 只有刚写入且与地址参数一致时才接受 */
function 读取回退意图(): string | undefined {
  let 原始 = sessionStorage.getItem(回退意图存储键)
  sessionStorage.removeItem(回退意图存储键)
  if (原始 === null) return undefined
  let 解析 = 回退意图模式.safeParse(JSON.parse(原始))
  if (解析.success === false || Date.now() - 解析.data.at > 5 * 60 * 1000) return undefined
  if (new URLSearchParams(location.search).get('rollback') !== 解析.data.slotId) return undefined
  return 解析.data.slotId
}

function 进入维护台(): void {
  消息区.style.display = 'none'
  内容区.style.display = 'none'
  维护台宿主.style.display = ''
  显示维护台警告(维护台宿主, 作用域, (): void => {
    维护台宿主.style.display = 'none'
    消息区.style.display = ''
    内容区.style.display = ''
  })
}

async function 启动(): Promise<void> {
  启动运行日志收集('页面', 存储)
  容器.append(消息区, 内容区, 维护台宿主)
  await 渲染()
  let 意图槽id = 读取回退意图()
  if (意图槽id !== undefined) await 运行操作('回退', () => 执行回退(意图槽id))
}

启动().catch((错误: unknown) => {
  显示消息(`恢复页加载失败: ${取说明(错误)}`, true)
})
