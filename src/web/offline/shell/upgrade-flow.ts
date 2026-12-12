import { 项目标识 } from '../../../app/meta-info'
import {
  升级失败类型,
  升级日志,
  升级阶段,
  框架库键,
  检查可升级,
  版本号,
  版本目录,
} from '../../../model/offline-version/offline-version'
import { 清除本机登录令牌存储 } from '../../global/manager/api-token-key'
import { 请求启动器 } from '../offline-channel'
import {
  升级失败日志前缀,
  升级成功日志前缀,
  升级未完成日志,
  升级消息,
  升级消息模式,
  升级锁名,
  升级频道名,
  校验查询参数名,
} from '../offline-protocol'
import { 清理遗留升级 } from '../offline-recovery'
import { 离线存储 } from '../offline-store'
import { 使用校验资源独占锁 } from '../offline-verify-lifecycle'
import { 广播升级消息, 广播操作取消, 执行提交后收尾, 独占运行锁并执行, 独占运行锁超时错误 } from '../offline-version-op'
import { 创建隐藏校验框架 } from './upgrade-iframe'
import { 关闭校验框架 } from './verify-frame-close'

// 升级页的编排: 抢升级锁 -> 清理遗留 -> 下载 -> 独占 -> 校验 (预演迁移 + 启动验证) -> 提交.
// 全程持有升级锁; 独占阶段持有运行锁 (exclusive). 失败保留当前版本和数据, 资源释放确认后清理暂存库

let 校验阶段超时毫秒 = 30000
let 轮询间隔毫秒 = 200

export type 升级参数 = { 目标版本: 版本号; 空数据库: boolean }

export type 升级结果 =
  | { 结果: '成功' }
  | { 结果: '被占用' }
  | { 结果: '拒绝'; 说明: string }
  | { 结果: '失败'; 类型: 升级失败类型; 说明: string; 被其他页面挡住?: true }

class 升级流程错误 extends Error {
  public constructor(
    public readonly 类型: 升级失败类型,
    message: string,
    public readonly 被其他页面挡住: boolean = false,
  ) {
    super(message)
  }
}

class 校验资源关闭错误 extends Error {}

type 流程上下文 = {
  存储: 离线存储
  频道: BroadcastChannel
  参数: 升级参数
  作用域: string
  启动器: ServiceWorker
  报告: (阶段: 升级阶段 | '检查中') => void
}

function 广播(频道: BroadcastChannel, 消息: 升级消息): void {
  广播升级消息(频道, 消息)
}

function 暂停(毫秒: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 毫秒))
}

async function 写运行日志(存储: 离线存储, level: 'info' | 'warn' | 'error', message: string): Promise<void> {
  try {
    await 存储.追加运行日志({ at: Date.now(), level, source: '升级', message })
  } catch (错误) {
    console.error('升级页写入运行日志失败', 错误, message)
  }
}

async function 推进阶段(上下文: 流程上下文, 日志id: string, 阶段: 升级阶段): Promise<升级日志> {
  let 日志 = await 上下文.存储.更新升级日志(日志id, (旧) => ({ ...旧, stage: 阶段 }))
  通知阶段(上下文, 日志)
  return 日志
}

function 通知阶段(上下文: 流程上下文, 日志: 升级日志): void {
  上下文.报告(日志.stage)
  广播(上下文.频道, { type: '阶段变化', journalId: 日志.id, stage: 日志.stage, toVersion: 日志.toVersion })
}

async function 下载阶段(上下文: 流程上下文, 日志: 升级日志): Promise<void> {
  let 响应: Awaited<ReturnType<typeof 请求启动器>>
  try {
    响应 = await 请求启动器(上下文.启动器, { type: '升级下载', journalId: 日志.id }, undefined)
  } catch (错误) {
    throw new 升级流程错误('临时性', `下载升级版本失败: ${错误 instanceof Error ? 错误.message : String(错误)}`)
  }
  switch (响应.kind) {
    case '升级下载完成':
      break
    case '失败':
      // 网络, 签名, 哈希, 空间不足等: 重试或清理空间可能解决
      throw new 升级流程错误('临时性', 响应.error)
    case '状态':
    case '安装完成':
    case '已处理':
    case '无响应页面':
      throw new 升级流程错误('临时性', '启动器返回了意外的响应')
  }
  await 推进阶段上下文已下载(上下文, 日志.id)
}

async function 推进阶段上下文已下载(上下文: 流程上下文, 日志id: string): Promise<void> {
  // 启动器已在登记版本的同一事务里把阶段写成已下载, 这里只通知
  let 日志 = await 上下文.存储.读升级日志()
  if (日志 === undefined || 日志.id !== 日志id || 日志.stage !== '已下载')
    throw new 升级流程错误('临时性', '下载完成后升级日志状态异常')
  通知阶段(上下文, 日志)
}

/** 等待校验页完成: 日志阶段到已迁移, 且新版本页面报告启动成功. 每次阶段推进, 或校验心跳更新 (大数据库的复制和迁移期间) 都重新计时 */
async function 等待校验完成(上下文: 流程上下文, 日志id: string, 启动成功: () => boolean): Promise<void> {
  let 上次阶段: 升级阶段 | undefined
  let 上次心跳: number | undefined
  let 截止 = Date.now() + 校验阶段超时毫秒
  for (;;) {
    let 日志 = await 上下文.存储.读升级日志()
    if (日志 === undefined || 日志.id !== 日志id) throw new Error('校验期间升级日志消失')
    if (日志.failure !== null) throw new 升级流程错误(日志.failure.kind, 日志.failure.message)
    if (日志.stage !== 上次阶段) {
      上次阶段 = 日志.stage
      截止 = Date.now() + 校验阶段超时毫秒
      通知阶段(上下文, 日志)
    }
    if (日志.progressAt !== 上次心跳) {
      上次心跳 = 日志.progressAt
      截止 = Date.now() + 校验阶段超时毫秒
    }
    if (日志.stage === '已迁移' && 启动成功() === true) return
    if (Date.now() > 截止)
      throw new 升级流程错误(
        '必然性',
        `新版本自检超时 (阶段 ${日志.stage}, 页面${启动成功() ? '已' : '未'}报告启动成功)`,
      )
    await 暂停(轮询间隔毫秒)
  }
}

async function 校验并提交(上下文: 流程上下文, 日志id: string): Promise<void> {
  let { 存储, 频道, 作用域 } = 上下文
  let 日志 = await 推进阶段(上下文, 日志id, '独占中')
  let 登记 = await 存储.读版本登记(日志.toVersion)
  if (登记 === undefined) throw new 升级流程错误('临时性', `目标版本 ${日志.toVersion} 未登记`)

  let 已启动 = false
  let 监听频道 = new BroadcastChannel(升级频道名)
  监听频道.onmessage = (事件: MessageEvent<unknown>): void => {
    let 消息 = 升级消息模式.parse(事件.data)
    if (消息.type === '校验页启动成功' && 消息.journalId === 日志id) 已启动 = true
  }
  let 地址 = `${作用域}${版本目录(日志.toVersion)}${登记.manifest.entry}?${校验查询参数名}=${日志id}`
  let 校验框架 = 创建隐藏校验框架(地址)
  let 校验失败: { 原因: unknown } | undefined
  try {
    await 等待校验完成(上下文, 日志id, () => 已启动)
  } catch (错误) {
    校验失败 = { 原因: 错误 }
  } finally {
    监听频道.close()
    try {
      await 关闭校验框架(校验框架, 日志id)
    } catch (错误) {
      let 原因 = 校验失败 === undefined ? 错误 : new AggregateError([校验失败.原因, 错误], '校验和关闭资源均失败')
      throw new 校验资源关闭错误('校验资源关闭未确认, 已保持原版本; 请关闭其他页面后重试', { cause: 原因 })
    }
  }
  if (校验失败 !== undefined) throw 校验失败.原因

  await 使用校验资源独占锁(日志id, async (): Promise<void> => {
    日志 = await 推进阶段(上下文, 日志id, '验证中')
    await 提交(存储, 日志)
  })
  // 提交事务已成功, 新版本已经生效. 以下是收尾区: 任何一步失败都只记日志, 不能让升级被报告为失败 (那会触发失败清理流程)
  let 收尾失败 = await 执行提交后收尾('通知升级页阶段变化', (): void => 通知阶段(上下文, { ...日志, stage: '已提交' }))
  if (收尾失败 !== undefined) await 写运行日志(存储, 'warn', 收尾失败)
  // 升级日志会在下次恢复时清理 (如果这里没删掉)
  try {
    await 存储.提交事务([{ 仓库: 'kv', 类型: '删除', 键: 框架库键.升级日志 }])
  } catch (错误) {
    await 写运行日志(存储, 'warn', `升级已提交, 但删除升级日志失败, 将在下次恢复时清理: ${String(错误)}`)
  }
  // 本页立即清除令牌; 清除失败时其他页面和下次启动会按令牌代数补清
  收尾失败 = await 执行提交后收尾('清除本机登录令牌', 清除本机登录令牌存储)
  if (收尾失败 !== undefined) await 写运行日志(存储, 'warn', 收尾失败)
  await 写运行日志(
    存储,
    'info',
    `${升级成功日志前缀}: ${日志.fromVersion} -> ${日志.toVersion}${日志.emptyDatabase ? ' (空数据库)' : ''}`,
  )
  收尾失败 = await 执行提交后收尾('广播版本已切换', (): void =>
    广播(频道, { type: '版本已切换', version: 日志.toVersion }),
  )
  if (收尾失败 !== undefined) await 写运行日志(存储, 'warn', 收尾失败)
}

/** 一个 IndexedDB 事务: 槽表写入新槽, 当前指针切换, 日志阶段写为已提交 */
async function 提交(存储: 离线存储, 日志: 升级日志): Promise<void> {
  let 暂存槽 = 日志.stagingSlot
  if (暂存槽 === null) throw new 升级流程错误('必然性', '校验通过但升级日志没有暂存槽')
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined || 指针.version !== 日志.fromVersion) throw new Error('提交前当前指针已变化, 放弃升级')
  await 存储.提交事务([
    { 仓库: 'slots', 类型: '写入', 值: 暂存槽 },
    {
      仓库: 'kv',
      类型: '写入',
      键: 框架库键.当前指针,
      值: { version: 日志.toVersion, slotId: 暂存槽.id, switchedAt: Date.now() },
    },
    { 仓库: 'kv', 类型: '写入', 键: 框架库键.升级日志, 值: { ...日志, stage: '已提交' } },
  ])
}

async function 独占并校验(上下文: 流程上下文, 日志id: string): Promise<void> {
  try {
    await 独占运行锁并执行(上下文.频道, 日志id, (): Promise<void> => 校验并提交(上下文, 日志id))
  } catch (错误) {
    if (错误 instanceof 独占运行锁超时错误) throw new 升级流程错误('临时性', 错误.message, true)
    throw 错误
  }
}

function 转为失败结果(错误: unknown): Extract<升级结果, { 结果: '失败' }> {
  if (错误 instanceof 升级流程错误)
    return {
      结果: '失败',
      类型: 错误.类型,
      说明: 错误.message,
      ...(错误.被其他页面挡住 ? { 被其他页面挡住: true as const } : {}),
    }
  // 未预期的异常 (IndexedDB 失败等) 重试可能恢复, 按临时性处理
  return { 结果: '失败', 类型: '临时性', 说明: 错误 instanceof Error ? 错误.message : String(错误) }
}

async function 执行(上下文: 流程上下文): Promise<升级结果> {
  let { 存储, 参数 } = 上下文
  上下文.报告('检查中')
  try {
    if ((await 清理遗留升级(存储, { 保留已下载版本: false })) === '未提交已清理')
      await 写运行日志(存储, 'warn', 升级未完成日志)
  } catch (错误) {
    return {
      结果: '失败',
      类型: '临时性',
      说明: `清理上次未完成的升级失败: ${错误 instanceof Error ? 错误.message : String(错误)}`,
    }
  }
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) return { 结果: '拒绝', 说明: '尚未安装任何版本' }
  let 拒绝原因 = 检查可升级(
    参数.目标版本,
    指针.version,
    (await 存储.读全部版本登记()).map((登记) => 登记.version),
  )
  if (拒绝原因 !== undefined) return { 结果: '拒绝', 说明: 拒绝原因 }

  let 日志: 升级日志 = {
    id: crypto.randomUUID(),
    fromVersion: 指针.version,
    toVersion: 参数.目标版本,
    stage: '下载中',
    startedAt: Date.now(),
    downloadedNew: false,
    emptyDatabase: 参数.空数据库,
    stagingSlot: null,
    failure: null,
  }
  await 存储.提交事务([{ 仓库: 'kv', 类型: '写入', 键: 框架库键.升级日志, 值: 日志 }])
  通知阶段(上下文, 日志)

  try {
    await 下载阶段(上下文, 日志)
    await 独占并校验(上下文, 日志.id)
    return { 结果: '成功' }
  } catch (错误) {
    let 结果 = 转为失败结果(错误)
    await 写运行日志(存储, 'error', `${升级失败日志前缀} [${结果.类型}] ${结果.说明}`)
    await 存储.更新升级日志(日志.id, (旧) => ({
      ...旧,
      failure: 旧.failure ?? { kind: 结果.类型, message: 结果.说明 },
    }))
    if (错误 instanceof 校验资源关闭错误) {
      // 先阻止迟到的校验初始化, 暂存库和日志留给取得资源独占锁后的恢复流程.
      广播操作取消(上下文.频道, 日志.id, 结果.类型, 结果.说明)
      return 结果
    }
    广播操作取消(上下文.频道, 日志.id, 结果.类型, 结果.说明)
    try {
      // 已下载的新版本保留, 重试或改用空数据库升级时不用重新下载
      await 清理遗留升级(存储, { 保留已下载版本: true })
    } catch (清理错误) {
      await 写运行日志(存储, 'error', `升级失败后的清理也失败了, 将在下次恢复时处理: ${String(清理错误)}`)
    }
    return 结果
  }
}

/** 运行一次完整升级. 抢不到升级锁说明另一个升级正在进行 */
export async function 运行升级(参数: 升级参数, 报告: 流程上下文['报告']): Promise<升级结果> {
  if ('locks' in navigator === false) return { 结果: '拒绝', 说明: '当前浏览器不支持 Web Locks API' }
  let 注册 = await navigator.serviceWorker.ready
  let 启动器 = 注册.active
  if (启动器 === null) return { 结果: '拒绝', 说明: '启动器未处于激活状态' }
  let 存储 = new 离线存储(项目标识)
  let 频道 = new BroadcastChannel(升级频道名)
  try {
    return await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<升级结果> => {
      if (锁 === null) return { 结果: '被占用' }
      return await 执行({ 存储, 频道, 参数, 作用域: 注册.scope, 启动器, 报告 })
    })
  } finally {
    频道.close()
    存储.关闭()
  }
}
