import { 框架库键, 运行日志 } from '../../model/offline-version/offline-version'
import { 升级未完成日志, 升级锁名 } from './offline-protocol'
import { 删除槽数据库 } from './offline-slot-file'
import { 离线存储 } from './offline-store'
import { 使用校验资源独占锁 } from './offline-verify-lifecycle'

// 升级日志的清理与断电恢复. 启动器, 升级页共用. 调用方必须已持有升级锁 (见 尝试恢复未完成的升级)

export type 日志记录函数 = (level: 运行日志['level'], message: string, source: 运行日志['source']) => Promise<void>
export type 清理结果 = '无日志' | '未提交已清理' | '已提交已收尾'

/**
 * 清理升级日志留下的现场.
 * - 阶段为已提交: 确认指针已指向目标版本后删除日志 (提交是一个事务, 指针必然已切换).
 * - 其他阶段: 删除本次升级产生的槽文件; 目标版本是本次新下载的, 则删除登记和缓存 (保留已下载版本为 true 时保留); 最后删除日志.
 * 指针永远不动. 任一步失败都抛出, 日志保留, 下次可重试
 */
export async function 清理遗留升级(存储: 离线存储, 选项: { 保留已下载版本: boolean }): Promise<清理结果> {
  let 日志 = await 存储.读升级日志()
  if (日志 === undefined) return '无日志'
  return await 使用校验资源独占锁(日志.id, () => 清理已独占的升级(存储, 日志.id, 选项))
}

async function 清理已独占的升级(存储: 离线存储, 日志id: string, 选项: { 保留已下载版本: boolean }): Promise<清理结果> {
  let 日志 = await 存储.读升级日志()
  if (日志 === undefined) return '无日志'
  if (日志.id !== 日志id) throw new Error('等待校验资源释放期间升级日志已变化, 拒绝清理')
  let 指针 = await 存储.读当前指针()

  if (日志.stage === '已提交') {
    let 一致 = 指针?.version === 日志.toVersion && (日志.stagingSlot === null || 指针.slotId === 日志.stagingSlot.id)
    if (一致 === false)
      throw new Error(`升级日志标记为已提交, 但当前指针 (${指针?.version ?? '无'}) 不在目标版本 ${日志.toVersion}`)
    await 存储.提交事务([{ 仓库: 'kv', 类型: '删除', 键: 框架库键.升级日志 }])
    return '已提交已收尾'
  }

  if (日志.stagingSlot !== null) {
    if (指针?.slotId === 日志.stagingSlot.id) throw new Error('当前指针引用了未提交升级的暂存槽, 拒绝删除')
    await 删除槽数据库(日志.stagingSlot.fileName)
  }
  if (日志.downloadedNew === true && 选项.保留已下载版本 === false && 指针?.version !== 日志.toVersion) {
    let 登记 = await 存储.读版本登记(日志.toVersion)
    await 存储.提交事务([{ 仓库: 'versions', 类型: '删除', 键: 日志.toVersion }])
    if (登记 !== undefined) await caches.delete(登记.cacheName)
  }
  await 存储.提交事务([{ 仓库: 'kv', 类型: '删除', 键: 框架库键.升级日志 }])
  return '未提交已清理'
}

/** 断电恢复入口: 只有立即拿到升级锁 (没有活着的升级页) 时才处理, 否则跳过, 避免误删进行中的升级 */
export async function 尝试恢复未完成的升级(存储: 离线存储, 记录: 日志记录函数): Promise<void> {
  if ('locks' in navigator === false) throw new Error('当前环境不支持 Web Locks API, 无法安全地恢复升级')
  await navigator.locks.request(升级锁名, { ifAvailable: true }, async (锁): Promise<void> => {
    if (锁 === null) return
    let 结果 = await 清理遗留升级(存储, { 保留已下载版本: false })
    switch (结果) {
      case '无日志':
        return
      case '未提交已清理':
        await 记录('warn', 升级未完成日志, '升级')
        return
      case '已提交已收尾':
        await 记录('info', '上次升级已提交, 已清理升级日志', '升级')
        return
    }
  })
}
