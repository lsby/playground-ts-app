import { 当前指针, 数据库槽, 框架库键 } from '../../../model/offline-version/offline-version'
import { 删除槽数据库, 读取槽数据库大小 } from '../offline-slot-file'
import { 事务操作 } from '../offline-store'
import { 检查剩余空间 } from './backup-flow'
import { 外壳SQLite客户端 } from './shell-sqlite-client'

// 补丁, 维护快照等 "复制后切换" 操作共用: 把一个槽复制成新槽, 失败时丢弃新文件, 成功时用一个事务切换指针

/** 新槽的文件名. 与升级的暂存槽一致: SQLite 的 IndexedDB VFS 限制路径最长 64 字节, 所以只用 uuid, 不带项目标识 */
export function 新槽文件名(槽id: string): string {
  return `slot-${槽id.replaceAll('-', '')}.db`
}

/**
 * 把源槽的数据库复制成新文件, 返回新槽记录 (尚未写入槽表, 由调用方在事务里提交). 源库为空或空间不足时抛出.
 * 复制失败会清理新文件; 复制成功后调用方失败必须自行调用 丢弃新槽文件
 */
export async function 复制为新槽(客户端: 外壳SQLite客户端, 源: 数据库槽, 原因: 数据库槽['reason']): Promise<数据库槽> {
  let 大小 = await 读取槽数据库大小(源.fileName)
  if (大小 === 0) throw new Error('当前数据库槽是空的 (还没有写入过任何数据), 没有可复制的内容')
  let 空间问题 = await 检查剩余空间(大小 * 2)
  if (空间问题 !== undefined) throw new Error(空间问题)
  let 槽id = crypto.randomUUID()
  let 新槽: 数据库槽 = {
    id: 槽id,
    fileName: 新槽文件名(槽id),
    version: 源.version,
    createdAt: Date.now(),
    reason: 原因,
  }
  try {
    await 客户端.复制(源.fileName, 新槽.fileName)
  } catch (错误) {
    await 丢弃新槽文件(新槽, 客户端)
    throw 错误
  }
  return 新槽
}

/**
 * 删除新槽的数据库文件. 先终止外壳 SQLite Worker: 它刚操作过这个文件, 连接可能还没释放, 不终止的话删除要等到超时.
 * 客户端之后再用会自动重新创建 Worker
 */
export async function 丢弃新槽文件(槽: 数据库槽, 客户端: 外壳SQLite客户端): Promise<void> {
  客户端.关闭()
  try {
    await 删除槽数据库(槽.fileName)
  } catch (错误) {
    // 文件没删掉也不会被任何记录引用, 一键清理会收走. 不能掩盖调用方真正的失败原因
    console.error('丢弃新槽的数据库文件失败', 错误)
  }
}

/** 切换当前指针到某个槽的事务操作: 指针改写, 同时写入待清除登录令牌标记 */
export function 切换指针操作(槽: 数据库槽): 事务操作[] {
  let 指针: 当前指针 = { version: 槽.version, slotId: 槽.id, switchedAt: Date.now() }
  return [
    { 仓库: 'kv', 类型: '写入', 键: 框架库键.当前指针, 值: 指针 },
    { 仓库: 'kv', 类型: '写入', 键: 框架库键.待清除登录令牌, 值: true },
  ]
}
