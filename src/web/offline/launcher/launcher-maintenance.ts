/// <reference lib="webworker" />

import { 项目标识 } from '../../../app/meta-info'
import { 启动器协议版本, 是版本缓存名, 框架库键 } from '../../../model/offline-version/offline-version'
import { 清理孤立槽文件 } from '../offline-manage'
import { 升级锁名, 外壳缓存名前缀 } from '../offline-protocol'
import { 尝试恢复未完成的升级 } from '../offline-recovery'
import { 存储, 当前外壳缓存名, 记录日志 } from './launcher-context'

let 安装包临时缓存前缀 = `${项目标识}-pkgtmp-`

/**
 * 协议 2 的幂等升级 (启动器激活时执行): 给没有 cacheName 的旧登记补上按旧规则推导的缓存名. 已经有 cacheName 的记录不动.
 * 这是设计规定的启动器协议升级步骤, 不是临时兼容: 之后所有代码只认登记里的 cacheName. 失败时抛出, 调用方不能继续读登记
 */
export async function 升级旧版本登记(): Promise<void> {
  let 数量 = await 存储.补全旧版本登记缓存名()
  if (数量 !== 0) await 记录日志('info', `启动器协议升级: 已给 ${数量} 条旧版本登记补上缓存名`)
}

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
export async function 清理残留缓存(选项: { 清理其他外壳缓存: boolean }): Promise<void> {
  await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<void> => {
    if (锁 === null) return
    await 清理残留缓存内部(选项.清理其他外壳缓存)
  })
}

/**
 * 崩溃后的收尾: 删除没有槽记录引用的槽文件 (升级复制到一半, 补丁或导入的新槽还没登记时被打断留下的).
 * 同样只在能立即拿到升级锁 (没有任何版本操作在进行) 时处理, 升级日志还在时由日志恢复负责
 */
async function 清理孤立槽(): Promise<void> {
  await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<void> => {
    if (锁 === null) return
    let 数量 = await 清理孤立槽文件(存储, 项目标识)
    if (数量 !== 0) await 记录日志('info', `已清理没有记录的残留数据库文件: ${数量} 个`)
  })
}

async function 清理残留缓存内部(清理其他外壳缓存: boolean): Promise<void> {
  let 已登记缓存名 = new Set((await 存储.读全部版本登记()).map((登记) => 登记.cacheName))
  for (let 缓存名 of await caches.keys()) {
    if (是版本缓存名(项目标识, 缓存名) === true) {
      if (已登记缓存名.has(缓存名) === true) continue
      await caches.delete(缓存名)
      await 记录日志('info', `已清理未登记的版本缓存: ${缓存名}`)
    } else if (清理其他外壳缓存 === true && 缓存名.startsWith(外壳缓存名前缀) === true && 缓存名 !== 当前外壳缓存名()) {
      // 只在 activate 时清理: 此时本启动器已接管, 旧启动器的外壳缓存不再被使用. 启动器脚本被求值 (唤醒, 或新启动器刚安装还在等待激活) 时
      // 旧启动器可能仍在服务页面, 绝不能删它的外壳缓存
      await caches.delete(缓存名)
      await 记录日志('info', `已清理旧启动器的外壳缓存: ${缓存名}`)
    } else if (缓存名.startsWith(安装包临时缓存前缀) === true) {
      // 旧启动器 (协议 1) 的安装包修复遗留的临时缓存 (现在的修复直接写新的版本缓存, 不再有它). 持有版本操作锁时才会执行到这里
      await caches.delete(缓存名)
      await 记录日志('info', `已清理安装包遗留的临时缓存: ${缓存名}`)
    }
  }
}

/**
 * 升级日志恢复入口. 只有拿得到升级锁 (没有活着的升级页) 才处理; 失败只记日志, 不影响启动器工作, 下次再试.
 * 恢复之后顺带收走崩溃遗留的未登记缓存和孤立槽文件 (各自同样只在拿得到升级锁时才动手)
 */
export async function 恢复未完成的升级(): Promise<void> {
  try {
    await 尝试恢复未完成的升级(存储, 记录日志)
    // 不清理其他外壳缓存: 正在等待激活的新启动器也会执行到这里, 旧启动器还在使用它自己的外壳缓存
    await 清理残留缓存({ 清理其他外壳缓存: false })
    await 清理孤立槽()
  } catch (错误) {
    await 记录日志('error', `恢复未完成的升级失败: ${错误 instanceof Error ? 错误.message : String(错误)}`, '升级')
  }
}
