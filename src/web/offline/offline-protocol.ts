import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 版本号模式, 运行日志模式 } from '../../model/offline-version/offline-version'

// 页面与启动器之间的消息契约. 请求通过 MessageChannel 发送, 响应经由随请求传入的端口返回

export let 启动器请求模式 = z.discriminatedUnion('type', [
  z.object({ type: z.literal('查询状态') }).strict(),
  z.object({ type: z.literal('首次安装') }).strict(),
  z.object({ type: z.literal('报告启动成功') }).strict(),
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
  z.object({ kind: z.literal('已处理') }).strict(),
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

// 业务页面在启动成功后派发的窗口事件, 启动器注入的健康脚本监听它
export let 启动成功事件名 = 'offline-app-started'
export let 恢复页文件名 = 'recovery.html'
export let 启动器脚本文件名 = 'sw.js'
export let 外壳缓存名 = (协议版本: number): string => `${项目标识}-shell-${协议版本}`
