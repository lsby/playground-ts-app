import { 项目标识 } from '../../../app/meta-info'
import { 备份文件扩展名, 检查备份迁移兼容, 版本号模式 } from '../../../model/offline-version/offline-version'
import { 备份文件名, 编码备份, 解析备份 } from '../offline-backup'
import { 删除槽数据库 } from '../offline-slot-file'
import { 离线存储 } from '../offline-store'
import { 持有版本操作锁, 版本操作被占用提示 } from '../offline-version-op'
import { 外壳SQLite客户端, 外壳SQLite错误 } from './shell-sqlite-client'

// 外部备份的导出与导入. 数据库读写都经恢复页自带的外壳 SQLite Worker, 不依赖业务版本.
// 导入只能得到一个新槽, 不覆盖任何现有数据

export type 导出结果 =
  | { 结果: '成功'; 文件名: string; 内容: Blob }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '失败'; 说明: string }

export type 导入结果 =
  | { 结果: '成功'; 新槽id: string; 版本: string; 文件大小: number }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '拒绝'; 说明: string }
  | { 结果: '失败'; 说明: string }

function 取说明(错误: unknown): string {
  if (错误 instanceof 外壳SQLite错误 && 错误.空间不足 === true) return `存储空间不足: ${错误.message}`
  return 错误 instanceof Error ? 错误.message : String(错误)
}

export async function 导出备份(槽id: string): Promise<导出结果> {
  let 存储 = new 离线存储(项目标识)
  let 数据库 = new 外壳SQLite客户端()
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<导出结果> => {
      let 槽 = await 存储.读数据库槽(槽id)
      if (槽 === undefined) return { 结果: '失败', 说明: '数据库槽不存在' }
      let 摘要: Awaited<ReturnType<外壳SQLite客户端['读取摘要']>>
      let 字节: Uint8Array<ArrayBuffer>
      try {
        字节 = await 数据库.导出(槽.fileName)
        if (字节.byteLength === 0)
          return { 结果: '失败', 说明: '这个数据库槽是空的 (还没有写入过任何数据), 没有可导出的内容' }
        摘要 = await 数据库.读取摘要(槽.fileName)
      } catch (错误) {
        return { 结果: '失败', 说明: 取说明(错误) }
      }
      if (摘要.完整性问题 !== undefined)
        return { 结果: '失败', 说明: `数据库未通过完整性检查, 拒绝导出: ${摘要.完整性问题}` }
      let 内容 = await 编码备份(项目标识, 槽.version, 摘要.迁移名列表, 字节)
      return { 结果: '成功', 文件名: 备份文件名(项目标识, 槽.version, 备份文件扩展名), 内容 }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    数据库.关闭()
    存储.关闭()
  }
}

/** 估算导入需要的空间: 文件本身加上读写过程中的副本. 浏览器无法估算时不拦截, 由写入时的空间不足错误兜底 */
export async function 检查剩余空间(需要字节: number): Promise<string | undefined> {
  let 估算 = await navigator.storage.estimate()
  if (估算.usage === undefined || 估算.quota === undefined) return undefined
  let 剩余 = 估算.quota - 估算.usage
  if (剩余 < 需要字节)
    return `存储空间不足: 剩余约 ${剩余} 字节, 导入至少需要 ${需要字节} 字节, 请先清理旧版本或数据库槽`
  return undefined
}

export async function 导入备份(文件内容: ArrayBuffer): Promise<导入结果> {
  let 存储 = new 离线存储(项目标识)
  let 数据库 = new 外壳SQLite客户端()
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<导入结果> => {
      let 已解析: Awaited<ReturnType<typeof 解析备份>>
      try {
        已解析 = await 解析备份(文件内容)
      } catch (错误) {
        return { 结果: '拒绝', 说明: 取说明(错误) }
      }
      let { 头, 数据库字节 } = 已解析
      if (头.project !== 项目标识)
        return { 结果: '拒绝', 说明: `备份来自另一个项目 (${头.project}), 不能导入到 ${项目标识}` }
      let 登记 = await 存储.读版本登记(版本号模式.parse(头.version))
      if (登记 === undefined)
        return {
          结果: '拒绝',
          说明: `备份绑定的版本 ${头.version} 没有安装在本机 (可能已被删除), 无法导入. 请先用离线安装包安装该版本`,
        }
      // 先按文件头里的迁移名核对 (名称必须在目标版本的迁移链里, 且构成链的前缀); 导入后再按数据库里的真实记录 (含校验和) 核对一次
      let 迁移问题 = 检查备份迁移兼容(
        头.migrations.map((名称) => ({ name: 名称 })),
        登记.manifest,
        头.version,
      )
      if (迁移问题 !== undefined) return { 结果: '拒绝', 说明: 迁移问题 }
      let 空间问题 = await 检查剩余空间(数据库字节.byteLength * 2)
      if (空间问题 !== undefined) return { 结果: '拒绝', 说明: 空间问题 }

      let 槽id = crypto.randomUUID()
      // 与升级的暂存槽一致: SQLite 的 IndexedDB VFS 限制路径最长 64 字节, 所以只用 uuid, 不带项目标识
      let 文件名 = `slot-${槽id.replaceAll('-', '')}.db`
      try {
        await 数据库.导入(文件名, 数据库字节)
        let 摘要 = await 数据库.读取摘要(文件名)
        if (摘要.完整性问题 !== undefined) throw new Error(`导入后的数据库未通过完整性检查: ${摘要.完整性问题}`)
        if (JSON.stringify(摘要.迁移名列表) !== JSON.stringify(头.migrations))
          throw new Error('备份文件头中的迁移记录与数据库实际内容不一致')
        let 校验和问题 = 检查备份迁移兼容(摘要.迁移列表, 登记.manifest, 头.version)
        if (校验和问题 !== undefined) throw new Error(校验和问题)
        await 存储.提交事务([
          {
            仓库: 'slots',
            类型: '写入',
            值: { id: 槽id, fileName: 文件名, version: 头.version, createdAt: Date.now(), reason: '导入备份' },
          },
        ])
      } catch (错误) {
        // 槽记录没写成, 新文件不会被任何地方引用, 立即删掉
        try {
          await 删除槽数据库(文件名)
        } catch (清理错误) {
          console.error('导入失败后清理新数据库文件也失败了', 清理错误)
        }
        return { 结果: '失败', 说明: 取说明(错误) }
      }
      return { 结果: '成功', 新槽id: 槽id, 版本: 头.version, 文件大小: 数据库字节.byteLength }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    数据库.关闭()
    存储.关闭()
  }
}
