import { 项目标识 } from '../../../app/meta-info'
import { 检查补丁适用, 补丁载荷, 解析补丁外层, 解析补丁载荷 } from '../../../model/offline-version/offline-maintenance'
import { 清除本机登录令牌存储 } from '../../global/manager/api-token-key'
import { 读取签名公钥列表 } from '../offline-config'
import { 验证签名 } from '../offline-crypto'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 升级频道名 } from '../offline-protocol'
import { 读取槽数据库大小 } from '../offline-slot-file'
import { 离线存储 } from '../offline-store'
import {
  广播升级消息,
  广播操作取消,
  执行提交后收尾,
  持有版本操作锁,
  版本操作被占用提示,
  独占运行锁并执行,
  独占运行锁超时错误,
} from '../offline-version-op'
import { 运行JS脚本 } from './js-runner'
import { 外壳SQLite客户端 } from './shell-sqlite-client'
import { 丢弃新槽文件, 切换指针操作, 复制为新槽 } from './slot-copy'

// 补丁应用 (恢复页). 先验签再解析载荷, 再检查适用条件; 执行采用 "复制后切换", 与升级同一套思路:
// 版本操作锁 -> 独占运行锁 -> 当前槽复制成新槽 -> 在新槽上执行 -> 完整性检查 -> 一个事务切换指针.
// 提交事务之前失败就删除新槽, 指针不动; 提交成功之后新槽就是当前槽, 绝不能再删除它, 令牌清除, 广播, 写日志都放在收尾区, 失败只记日志

export let 补丁操作名 = '应用补丁'
let 返回值展示上限 = 500

export type 补丁预检结果 = { 载荷: 补丁载荷; 已应用过: boolean }

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

/** 验签并检查适用条件. 未签名或验签失败的补丁一律拒绝 (只能在维护台高级模式当作任意 JS 运行) */
export async function 预检补丁(文本: string, 存储: 离线存储): Promise<补丁预检结果> {
  let 外层: ReturnType<typeof 解析补丁外层>
  try {
    外层 = 解析补丁外层(文本)
  } catch (错误) {
    throw new Error(`不是有效的补丁文件: ${取说明(错误)}`)
  }
  let 载荷字节 = new Uint8Array(外层.载荷字节)
  if ((await 验证签名(读取签名公钥列表(), 载荷字节.buffer, 外层.签名)) === false)
    throw new Error('补丁签名验证失败: 未签名, 被篡改或不是本项目的签名密钥签发的补丁, 拒绝应用')
  let 载荷: 补丁载荷
  try {
    载荷 = 解析补丁载荷(外层.载荷字节)
  } catch (错误) {
    throw new Error(`补丁载荷格式不正确: ${取说明(错误)}`)
  }
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) throw new Error('尚未安装任何版本, 不能应用补丁')
  let 登记 = await 存储.读版本登记(指针.version)
  if (登记 === undefined) throw new Error(`当前版本 ${指针.version} 没有登记记录`)
  let 不适用原因 = 检查补丁适用(载荷, 项目标识, 指针.version, 登记.manifest)
  if (不适用原因 !== undefined) throw new Error(不适用原因)
  let 已应用过 = (await 存储.读最近维护日志(1000)).some(
    (日志) => 日志.operation === 补丁操作名 && 日志.success === true && 日志.detail.includes(载荷.patchId),
  )
  return { 载荷, 已应用过 }
}

export type 补丁应用结果 =
  | { 结果: '成功'; 说明: string }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '拒绝'; 说明: string }
  | { 结果: '失败'; 说明: string; 被其他页面挡住?: true }

async function 在新槽上执行(
  载荷: 补丁载荷,
  客户端: 外壳SQLite客户端,
  新槽文件名: string,
  存储: 离线存储,
): Promise<string> {
  switch (载荷.kind) {
    case 'sql': {
      // 整段 SQL 在一个事务里执行, 任何一条失败整体回滚
      let 结果 = await 客户端.执行SQL(新槽文件名, 载荷.code, { 只读: false, 事务: true, 最大行数: 1 })
      return `SQL 补丁执行完成, 影响 ${结果.变更行数} 行`
    }
    case 'js': {
      let 返回值 = await 运行JS脚本(载荷.code, {
        执行SQL: async (sql) =>
          (await 客户端.执行SQL(新槽文件名, sql, { 只读: false, 事务: false, 最大行数: 1000 })).结果集,
        读取版本记录: () => 存储.读全部版本登记(),
      })
      let 展示 =
        返回值 === undefined ? '' : 返回值.length > 返回值展示上限 ? `${返回值.slice(0, 返回值展示上限)}...` : 返回值
      return `JS 补丁执行完成${展示 === '' ? '' : `, 返回: ${展示}`}`
    }
  }
}

/** 应用已预检通过的补丁. 调用方应已让用户确认 */
export async function 应用补丁(载荷: 补丁载荷, 报告: (文字: string) => void): Promise<补丁应用结果> {
  let 存储 = new 离线存储(项目标识)
  let 频道 = new BroadcastChannel(升级频道名)
  let 客户端 = new 外壳SQLite客户端()
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<补丁应用结果> => {
      // 持锁后重新检查: 预检之后指针可能变了
      let 指针 = await 存储.读当前指针()
      if (指针 === undefined) return { 结果: '拒绝', 说明: '尚未安装任何版本' }
      let 登记 = await 存储.读版本登记(指针.version)
      if (登记 === undefined) return { 结果: '拒绝', 说明: `当前版本 ${指针.version} 没有登记记录` }
      let 不适用原因 = 检查补丁适用(载荷, 项目标识, 指针.version, 登记.manifest)
      if (不适用原因 !== undefined) return { 结果: '拒绝', 说明: 不适用原因 }
      let 当前槽 = await 存储.读数据库槽(指针.slotId)
      if (当前槽 === undefined) return { 结果: '拒绝', 说明: `当前指针指向的数据库槽不存在: ${指针.slotId}` }
      if ((await 读取槽数据库大小(当前槽.fileName)) === 0)
        return { 结果: '拒绝', 说明: '当前数据库槽是空的 (还没有写入过任何数据), 没有可修复的内容' }

      let 操作id = crypto.randomUUID()
      let 摘要 = `补丁 ${载荷.patchId} (${载荷.kind}, 版本 ${指针.version}): ${载荷.description}`
      try {
        let 说明 = await 独占运行锁并执行(频道, 操作id, async (): Promise<string> => {
          报告('正在复制当前数据库...')
          let 新槽 = await 复制为新槽(客户端, 当前槽, '补丁结果')
          let 执行说明: string
          // 提交之前的任何失败都要丢弃新槽 (新槽没有被任何记录引用, 提交要么整体成功要么整体失败)
          try {
            报告('正在新数据库上执行补丁...')
            执行说明 = await 在新槽上执行(载荷, 客户端, 新槽.fileName, 存储)
            报告('正在检查新数据库的完整性...')
            let 检查 = await 客户端.读取摘要(新槽.fileName)
            if (检查.完整性问题 !== undefined) throw new Error(`补丁执行后的数据库未通过检查: ${检查.完整性问题}`)
            let 现指针 = await 存储.读当前指针()
            if (现指针?.version !== 指针.version || 现指针.slotId !== 指针.slotId)
              throw new Error('提交前当前指针已变化, 放弃应用补丁')
            await 存储.提交事务([{ 仓库: 'slots', 类型: '写入', 值: 新槽 }, ...切换指针操作(新槽)])
          } catch (错误) {
            await 丢弃新槽文件(新槽, 客户端)
            throw 错误
          }
          // 已提交: 以下是收尾区
          let 收尾说明: string[] = []
          for (let 说明 of [
            await 执行提交后收尾('清除本机登录令牌', 清除本机登录令牌存储),
            await 执行提交后收尾('广播版本已切换', (): void =>
              广播升级消息(频道, { type: '版本已切换', version: 新槽.version }),
            ),
          ]) {
            if (说明 !== undefined) 收尾说明.push(说明)
          }
          return [
            `${执行说明}. 已切换到新数据库槽 ${新槽.id}, 旧槽 ${当前槽.id} 原样保留, 可以在槽列表里回退`,
            ...收尾说明,
          ].join('. ')
        })
        await 记录维护操作(存储, 补丁操作名, `${摘要}. ${说明}`, true)
        return { 结果: '成功', 说明 }
      } catch (错误) {
        广播操作取消(频道, 操作id, undefined, 取说明(错误))
        await 记录维护操作(存储, 补丁操作名, `${摘要}. 失败, 当前指针未改动: ${取说明(错误)}`, false)
        return {
          结果: '失败',
          说明: 取说明(错误),
          ...(错误 instanceof 独占运行锁超时错误 ? { 被其他页面挡住: true as const } : {}),
        }
      }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    客户端.关闭()
    频道.close()
    存储.关闭()
  }
}
