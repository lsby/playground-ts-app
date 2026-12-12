/// <reference lib="webworker" />

import { z } from 'zod'
import { 项目标识 } from '../../../app/meta-info'
import { 启动器协议版本, 运行日志 } from '../../../model/offline-version/offline-version'
import { 外壳缓存名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'

declare let self: ServiceWorkerGlobalScope

export let 存储 = new 离线存储(项目标识)

/** 当前启动器对应的外壳缓存名. 外壳指纹由构建脚本追加在 sw.js 末尾 (见 scripts/public/offline/build-offline.ts) */
export function 当前外壳缓存名(): string {
  let 指纹 = z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .parse(Reflect.get(globalThis, '离线外壳指纹'))
  return 外壳缓存名(启动器协议版本, 指纹)
}

/** 启动器作用域 URL, 以 / 结尾 */
export function 获得作用域(): URL {
  return new URL(self.registration.scope)
}

/** 启动器脚本自身相对作用域的路径 */
export function 获得启动器脚本相对路径(): string {
  let 作用域 = 获得作用域()
  return new URL(self.location.href).pathname.slice(作用域.pathname.length)
}

export async function 记录日志(
  level: 运行日志['level'],
  message: string,
  source: 运行日志['source'] = '启动器',
): Promise<void> {
  try {
    await 存储.追加运行日志({ at: Date.now(), level, source, message })
  } catch (错误) {
    // 日志写入失败不能影响请求处理, 但必须留痕
    console.error('启动器写入运行日志失败', 错误, message)
  }
}

// 安装, 清理等会改动缓存与登记表的任务串行执行, 避免清理误删正在安装的缓存
let 维护队列: Promise<unknown> = Promise.resolve()
export function 串行执行<T>(任务: () => Promise<T>): Promise<T> {
  let 结果 = 维护队列.then(任务, 任务)
  维护队列 = 结果.catch(() => undefined)
  return 结果
}
