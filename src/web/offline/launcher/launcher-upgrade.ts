/// <reference lib="webworker" />

import { 项目标识 } from '../../../app/meta-info'
import {
  升级日志,
  框架库键,
  检查可升级,
  清单总大小,
  生成版本缓存名,
} from '../../../model/offline-version/offline-version'
import { 读取槽数据库大小 } from '../offline-slot-file'
import { 存储 } from './launcher-context'
import { 下载版本包, 广播阶段, 拉取最新版本清单, 检查空间 } from './launcher-install'

async function 读取下载中日志(日志id: string): Promise<升级日志> {
  let 日志 = await 存储.读升级日志()
  if (日志 === undefined) throw new Error('升级日志不存在, 无法下载升级版本')
  if (日志.id !== 日志id) throw new Error(`升级日志已变化: 期望 ${日志id}, 实际 ${日志.id}`)
  if (日志.stage !== '下载中') throw new Error(`升级日志阶段应为下载中, 实际为 ${日志.stage}`)
  return 日志
}

/**
 * 升级的第 3 步: 下载并校验目标版本 (复用首次安装的验签, 逐文件哈希), 登记版本, 并把日志推进到已下载.
 * 版本登记与日志阶段在同一个事务里提交, 避免断电后出现 "已登记但日志不知道是新下载的"
 */
export async function 升级下载(日志id: string): Promise<{ downloadedNew: boolean }> {
  let 日志 = await 读取下载中日志(日志id)
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) throw new Error('尚未安装任何版本, 无法升级')
  let 已登记 = await 存储.读全部版本登记()
  let 拒绝原因 = 检查可升级(
    日志.toVersion,
    指针.version,
    已登记.map((登记) => 登记.version),
  )
  if (拒绝原因 !== undefined) throw new Error(拒绝原因)

  // 数据库副本的体积: 空数据库升级不复制数据
  let 数据库字节 = 0
  if (日志.emptyDatabase === false) {
    let 当前槽 = await 存储.读数据库槽(指针.slotId)
    if (当前槽 === undefined) throw new Error(`当前指针指向的数据库槽不存在: ${指针.slotId}`)
    数据库字节 = await 读取槽数据库大小(当前槽.fileName)
  }

  if (已登记.some((登记) => 登记.version === 日志.toVersion) === true) {
    广播阶段('检查空间')
    await 检查空间(数据库字节)
    await 存储.更新升级日志(日志.id, (旧) => ({ ...旧, stage: '已下载', downloadedNew: false }))
    return { downloadedNew: false }
  }

  let { 版本, 清单, 版本根 } = await 拉取最新版本清单()
  if (版本 !== 日志.toVersion)
    throw new Error(`服务器上的最新版本是 ${版本}, 与要升级的 ${日志.toVersion} 不一致, 请重新检查更新`)

  广播阶段('检查空间', 清单)
  await 检查空间(清单总大小(清单) + 数据库字节)

  let 缓存名 = 生成版本缓存名(项目标识, 版本)
  try {
    await 下载版本包(清单, 版本根, 缓存名)
    广播阶段('写入记录', 清单)
    await 存储.提交事务([
      {
        仓库: 'versions',
        类型: '写入',
        值: { version: 版本, installedAt: Date.now(), manifest: 清单, verified: true, cacheName: 缓存名 },
      },
      { 仓库: 'kv', 类型: '写入', 键: 框架库键.升级日志, 值: { ...日志, stage: '已下载', downloadedNew: true } },
    ])
  } catch (错误) {
    await caches.delete(缓存名)
    throw 错误
  }
  return { downloadedNew: true }
}
