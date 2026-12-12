/// <reference lib="webworker" />

import { 项目标识 } from '../../../app/meta-info'
import { 启动器协议版本, 框架库键, 版本号模式, 版本缓存名 } from '../../../model/offline-version/offline-version'
import { 升级锁名, 外壳缓存名前缀 } from '../offline-protocol'
import { 尝试恢复未完成的升级 } from '../offline-recovery'
import { 存储, 当前外壳缓存名, 记录日志 } from './launcher-context'

let 版本缓存名前缀 = `${项目标识}-app-`
let 安装包临时缓存前缀 = `${项目标识}-pkgtmp-`

/** 记录启动器协议版本到框架库 (只升不降) */
export async function 记录启动器协议(): Promise<void> {
  let 已记录 = await 存储.读启动器协议版本()
  if (已记录 !== undefined && 已记录 >= 启动器协议版本) return
  await 存储.提交事务([{ 仓库: 'kv', 类型: '写入', 键: 框架库键.启动器协议, 值: 启动器协议版本 }])
}

/**
 * 删除不在版本登记里的版本缓存, 以及其他协议版本遗留的外壳缓存.
 * 升级的下载阶段缓存尚未登记, 因此只在能立即拿到升级锁 (没有升级在进行) 时清理
 */
export async function 清理残留缓存(): Promise<void> {
  await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<void> => {
    if (锁 === null) return
    await 清理残留缓存内部()
  })
}

async function 清理残留缓存内部(): Promise<void> {
  let 已登记缓存名 = new Set((await 存储.读全部版本登记()).map((登记) => 版本缓存名(项目标识, 登记.version)))
  for (let 缓存名 of await caches.keys()) {
    if (缓存名.startsWith(版本缓存名前缀) === true) {
      if (版本号模式.safeParse(缓存名.slice(版本缓存名前缀.length)).success === false) continue
      if (已登记缓存名.has(缓存名) === true) continue
      await caches.delete(缓存名)
      await 记录日志('info', `已清理未登记的版本缓存: ${缓存名}`)
    } else if (缓存名.startsWith(外壳缓存名前缀) === true && 缓存名 !== 当前外壳缓存名()) {
      // 只在 activate 时调用, 此时本启动器已接管, 旧启动器的外壳缓存不再被使用
      await caches.delete(缓存名)
      await 记录日志('info', `已清理旧启动器的外壳缓存: ${缓存名}`)
    } else if (缓存名.startsWith(安装包临时缓存前缀) === true) {
      // 持有版本操作锁时才会执行到这里, 不会误删正在进行的安装包操作
      await caches.delete(缓存名)
      await 记录日志('info', `已清理安装包遗留的临时缓存: ${缓存名}`)
    }
  }
}

/** 升级日志恢复入口. 只有拿得到升级锁 (没有活着的升级页) 才处理; 失败只记日志, 不影响启动器工作, 下次再试 */
export async function 恢复未完成的升级(): Promise<void> {
  try {
    await 尝试恢复未完成的升级(存储, 记录日志)
  } catch (错误) {
    await 记录日志('error', `恢复未完成的升级失败: ${错误 instanceof Error ? 错误.message : String(错误)}`, '升级')
  }
}
