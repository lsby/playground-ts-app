import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import {
  升级失败类型模式,
  升级阶段模式,
  版本号,
  版本号模式,
  运行日志模式,
} from '../../model/offline-version/offline-version'

// 页面与启动器之间的消息契约. 请求通过 MessageChannel 发送, 响应经由随请求传入的端口返回

export let 启动器请求模式 = z.discriminatedUnion('type', [
  z.object({ type: z.literal('查询状态') }).strict(),
  z.object({ type: z.literal('首次安装') }).strict(),
  z.object({ type: z.literal('报告启动成功') }).strict(),
  // 独占运行锁超时后, 请启动器列出没有响应的业务页面 (向每个业务窗口发探测消息, 没有及时回复的就是被冻结或卡住的), 用来告诉用户还有哪些页面没有退出
  z.object({ type: z.literal('列出无响应页面') }).strict(),
  // 下载并校验升级日志中的目标版本, 登记版本并把阶段推进到已下载. 日志由升级页事先写入
  z.object({ type: z.literal('升级下载'), journalId: z.string().min(1) }).strict(),
  z.object({
    type: z.literal('记录运行日志'),
    level: 运行日志模式.shape.level,
    source: 运行日志模式.shape.source,
    message: z.string(),
  }),
])
export type 启动器请求 = z.infer<typeof 启动器请求模式>

export let 启动器响应模式 = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('状态'),
      protocol: z.number().int().positive(),
      installed: z.boolean(),
      currentVersion: 版本号模式.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('安装完成'), version: 版本号模式 }).strict(),
  z.object({ kind: z.literal('升级下载完成'), downloadedNew: z.boolean() }).strict(),
  z.object({ kind: z.literal('已处理') }).strict(),
  z
    .object({
      kind: z.literal('无响应页面'),
      pages: z.array(z.object({ url: z.string(), visible: z.boolean() }).strict()),
    })
    .strict(),
  z.object({ kind: z.literal('失败'), error: z.string() }).strict(),
])
export type 启动器响应 = z.infer<typeof 启动器响应模式>

// 安装进度通过 BroadcastChannel 广播给所有页面
export let 安装进度频道名 = `${项目标识}-offline-install-progress`
export let 安装进度模式 = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('进度'),
      phase: z.enum(['验证签名', '检查空间', '下载文件', '写入记录']),
      doneBytes: z.number().int().nonnegative(),
      totalBytes: z.number().int().nonnegative(),
      doneFiles: z.number().int().nonnegative(),
      totalFiles: z.number().int().nonnegative(),
    })
    .strict(),
  z.object({ type: z.literal('完成'), version: 版本号模式 }).strict(),
  z.object({ type: z.literal('失败'), message: z.string() }).strict(),
])
export type 安装进度 = z.infer<typeof 安装进度模式>

// 启动器探测业务页面是否存活: 启动器向窗口发这条消息并附一个端口, 页面 (运行锁引导脚本) 立即在端口上回复. 被浏览器冻结或脚本卡死的页面不会回复
export let 页面探测消息类型 = '探测存活'

// 业务页面在启动成功后派发的窗口事件, 启动器注入的健康脚本监听它
export let 启动成功事件名 = 'offline-app-started'
export let 恢复页文件名 = 'recovery.html'
export let 启动器脚本文件名 = 'sw.js'
export let 外壳缓存名前缀 = `${项目标识}-shell-`
// 带外壳指纹: 新旧启动器各用各的外壳缓存, 新启动器安装失败不会破坏旧启动器正在使用的缓存
export let 外壳缓存名 = (协议版本: number, 外壳指纹: string): string =>
  `${外壳缓存名前缀}${协议版本}-${外壳指纹.slice(0, 16)}`

// 升级相关的锁与页面约定
// 升级锁: 升级页全程独占, 页面关闭, 崩溃, 断电时由浏览器自动释放. 断电恢复只在能立即拿到它时才处理
export let 升级锁名 = `${项目标识}-offline-upgrade`
// 运行锁: 每个业务标签页以 shared 持有, 升级页以 exclusive 请求
export let 运行锁名 = `${项目标识}-offline-running`
export let 独占运行锁超时毫秒 = 10000
// 启动器注入到业务 HTML 最前面的内联脚本在任何业务脚本之前以 shared 模式取得运行锁, 并把控制句柄挂在 window 的这个属性上.
// 离线管理器初始化时接管句柄 (而不是重新申请), 接管之前的 "请退出" 等消息由内联脚本自己响应
export let 运行锁控制句柄名 = '__offlineRunLock'
// markReady: 接管时锁不在手上 (还在排队) 的情况下, 接管方取得锁并核对页面版本后调用, 放行等待中的本地接口
export type 运行锁接管结果 = { held: boolean; release: () => void; markReady: () => void }
export type 运行锁控制句柄 = { ready: Promise<void>; takeOver: () => 运行锁接管结果 }
export let 升级页文件名 = 'upgrade.html'
// 校验模式: 升级页在隐藏 iframe 中打开新版本, 地址带升级日志 id
export let 校验查询参数名 = 'offline-verify'
// 校验释放锁: API 与 SQLite Worker 访问校验数据库前持有 shared; 关闭确认后, 提交和恢复清理持有 exclusive.
export let 校验释放锁名 = (日志id: string): string => `${项目标识}-offline-verify-hold-${日志id}`
// 业务页面发起升级时写入 sessionStorage, 升级页读取一次后删除, 防止别人构造链接直接触发升级
export let 升级意图存储键 = `${项目标识}-offline-upgrade-intent`
export let 升级意图模式 = z
  .object({ to: 版本号模式, empty: z.boolean(), at: z.number().int(), returnTo: z.string().min(1).optional() })
  .strict()
export type 升级意图 = z.infer<typeof 升级意图模式>

// 回退意图: 业务页面发起回退时写入 sessionStorage, 恢复页读取一次后删除, 防止别人构造链接直接触发回退
export let 回退意图存储键 = `${项目标识}-offline-rollback-intent`
export let 回退意图模式 = z.object({ slotId: z.string().min(1), at: z.number().int() }).strict()
export type 回退意图 = z.infer<typeof 回退意图模式>
// 恢复页的数据库锁与业务一致: 业务每次本地接口调用都以 exclusive 持有它, 外壳 Worker 操作槽时也必须持有
export let 纯前端数据库锁名 = `${项目标识}-pure-frontend-database`

export let 升级频道名 = `${项目标识}-offline-upgrade-channel`
export let 升级消息模式 = z.discriminatedUnion('type', [
  z.object({ type: z.literal('请退出'), journalId: z.string().min(1) }).strict(),
  z
    .object({ type: z.literal('阶段变化'), journalId: z.string().min(1), stage: 升级阶段模式, toVersion: 版本号模式 })
    .strict(),
  z
    .object({
      type: z.literal('升级取消'),
      journalId: z.string().min(1),
      kind: 升级失败类型模式.optional(),
      message: z.string(),
    })
    .strict(),
  z.object({ type: z.literal('版本已切换'), version: 版本号模式 }).strict(),
  z.object({ type: z.literal('校验页启动成功'), journalId: z.string().min(1) }).strict(),
])
export type 升级消息 = z.infer<typeof 升级消息模式>

/** 业务页面和 Worker 的地址形如 <作用域>v/<版本>/..., 由此解析出自己属于哪个版本; 非启动器管理的地址返回 undefined */
export function 从路径解析版本(路径: string): 版本号 | undefined {
  let 匹配 = /\/v\/(\d+\.\d+\.\d+)\//u.exec(路径)
  let 版本 = 版本号模式.safeParse(匹配?.[1])
  return 版本.success === true ? 版本.data : undefined
}

// 升级失败后写入运行日志 (来源 升级) 的固定格式, 读取上次失败原因时按它解析
export let 升级失败日志前缀 = '升级失败'
export let 升级成功日志前缀 = '升级成功'
export let 升级未完成日志 = '上次升级未完成，已保持原版本'
