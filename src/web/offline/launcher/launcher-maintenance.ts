/// <reference lib="webworker" />

import { 项目标识 } from '../../../app/meta-info'
import { 启动器协议版本, 框架库键, 版本号模式, 版本缓存名 } from '../../../model/offline-version/offline-version'
import { 外壳缓存名 } from '../offline-protocol'
import { 存储, 记录日志 } from './launcher-context'

let 版本缓存名前缀 = `${项目标识}-app-`
let 外壳缓存名前缀 = `${项目标识}-shell-`

/** 记录启动器协议版本到框架库 (只升不降) */
export async function 记录启动器协议(): Promise<void> {
  let 已记录 = await 存储.读启动器协议版本()
  if (已记录 !== undefined && 已记录 >= 启动器协议版本) return
  await 存储.提交事务([{ 仓库: 'kv', 类型: '写入', 键: 框架库键.启动器协议, 值: 启动器协议版本 }])
}

/** 删除不在版本登记里的版本缓存, 以及其他协议版本遗留的外壳缓存 */
export async function 清理残留缓存(): Promise<void> {
  let 已登记缓存名 = new Set((await 存储.读全部版本登记()).map((登记) => 版本缓存名(项目标识, 登记.version)))
  for (let 缓存名 of await caches.keys()) {
    if (缓存名.startsWith(版本缓存名前缀) === true) {
      if (版本号模式.safeParse(缓存名.slice(版本缓存名前缀.length)).success === false) continue
      if (已登记缓存名.has(缓存名) === true) continue
      await caches.delete(缓存名)
      await 记录日志('info', `已清理未登记的版本缓存: ${缓存名}`)
    } else if (缓存名.startsWith(外壳缓存名前缀) === true && 缓存名 !== 外壳缓存名(启动器协议版本)) {
      await caches.delete(缓存名)
      await 记录日志('info', `已清理旧协议的外壳缓存: ${缓存名}`)
    }
  }
}

/** 升级日志恢复入口. 阶段二实现还原逻辑, 目前日志不为空时只记一条运行日志 */
export async function 恢复未完成的升级(): Promise<void> {
  let 日志 = await 存储.读升级日志()
  if (日志 === undefined) return
  await 记录日志(
    'warn',
    `发现升级日志 (${日志.fromVersion} -> ${日志.toVersion}, 阶段 ${日志.stage}), 恢复逻辑尚未实现`,
  )
}
