import {
  当前指针,
  数据库槽,
  是本项目槽文件名,
  框架库键,
  检查可回退,
  清单总大小,
  版本号,
  版本登记,
} from '../../model/offline-version/offline-version'
import { 删除槽数据库, 槽数据库名, 读取槽数据库大小 } from './offline-slot-file'
import { 事务操作, 离线存储 } from './offline-store'

// 版本与数据库槽的列表, 删除, 清理, 回退提交. 不含界面, 不含锁: 调用方必须已持有版本操作锁 (见 offline-version-op)

export type 版本条目 = { 登记: 版本登记; 大小: number; 是当前: boolean; 绑定槽id: string[] }
export type 槽条目 = {
  槽: 数据库槽
  大小: number
  是当前: boolean
  // 槽绑定的版本包是否仍在. 不在时槽只能导出, 不能切换
  版本已登记: boolean
}
export type 版本与槽列表 = { 当前指针: 当前指针 | undefined; 版本: 版本条目[]; 槽: 槽条目[] }

export async function 列出版本与槽(存储: 离线存储): Promise<版本与槽列表> {
  let [指针, 登记列表, 槽列表] = await Promise.all([存储.读当前指针(), 存储.读全部版本登记(), 存储.读全部数据库槽()])
  let 已登记版本 = new Set(登记列表.map((登记) => 登记.version))
  let 槽条目列表: 槽条目[] = []
  for (let 槽 of 槽列表)
    槽条目列表.push({
      槽,
      大小: await 读取槽数据库大小(槽.fileName),
      是当前: 指针?.slotId === 槽.id,
      版本已登记: 已登记版本.has(槽.version),
    })
  let 版本条目列表 = 登记列表.map(
    (登记): 版本条目 => ({
      登记,
      大小: 清单总大小(登记.manifest),
      是当前: 指针?.version === 登记.version,
      绑定槽id: 槽列表.filter((槽) => 槽.version === 登记.version).map((槽) => 槽.id),
    }),
  )
  return { 当前指针: 指针, 版本: 版本条目列表, 槽: 槽条目列表 }
}

/** 一次删除要做的事. 可腾出字节是估算值 (版本包按清单大小, 槽按数据库文件大小) */
export type 删除计划 = { 版本: 版本号[]; 槽id: string[]; 可腾出字节: number }

function 汇总计划(列表: 版本与槽列表, 版本: 版本号[], 槽id: string[]): 删除计划 {
  let 版本大小 = 列表.版本
    .filter((条目) => 版本.includes(条目.登记.version))
    .reduce((和, 条目): number => 和 + 条目.大小, 0)
  let 槽大小 = 列表.槽.filter((条目) => 槽id.includes(条目.槽.id)).reduce((和, 条目): number => 和 + 条目.大小, 0)
  return { 版本, 槽id, 可腾出字节: 版本大小 + 槽大小 }
}

/** 删除版本: 当前版本不能删. 保留槽为 false 时连同绑定的槽一起删 */
export function 规划删除版本(列表: 版本与槽列表, 版本: 版本号, 保留槽: boolean): 删除计划 {
  let 条目 = 列表.版本.find((项) => 项.登记.version === 版本)
  if (条目 === undefined) throw new Error(`版本 ${版本} 未登记`)
  if (条目.是当前 === true) throw new Error(`版本 ${版本} 是当前使用的版本, 不能删除`)
  return 汇总计划(列表, [版本], 保留槽 ? [] : 条目.绑定槽id)
}

export function 规划删除槽(列表: 版本与槽列表, 槽id: string): 删除计划 {
  let 条目 = 列表.槽.find((项) => 项.槽.id === 槽id)
  if (条目 === undefined) throw new Error(`数据库槽 ${槽id} 不存在`)
  if (条目.是当前 === true) throw new Error('当前使用的数据库槽不能删除')
  return 汇总计划(列表, [], [槽id])
}

/** 一键清理: 所有非当前的版本和槽 (包括只保留了槽的, 和升级失败后保留的从未使用的版本) */
export function 规划一键清理(列表: 版本与槽列表): 删除计划 {
  return 汇总计划(
    列表,
    列表.版本.filter((条目) => 条目.是当前 === false).map((条目) => 条目.登记.version),
    列表.槽.filter((条目) => 条目.是当前 === false).map((条目) => 条目.槽.id),
  )
}

/**
 * 执行删除计划. 先在一个事务里删记录, 再删版本缓存, 最后删槽的 IndexedDB 文件:
 * 记录先于文件删除, 中途失败最多留下没人引用的文件 (一键清理会收走), 不会留下指向不存在文件的槽记录.
 * 执行前按当前指针重新核对, 绝不删除当前版本和当前槽
 */
export async function 执行删除(存储: 离线存储, 计划: 删除计划): Promise<void> {
  let 指针 = await 存储.读当前指针()
  if (指针 !== undefined) {
    if (计划.版本.includes(指针.version) === true) throw new Error(`版本 ${指针.version} 是当前使用的版本, 不能删除`)
    if (计划.槽id.includes(指针.slotId) === true) throw new Error('当前使用的数据库槽不能删除')
  }
  let 槽列表 = await 存储.读全部数据库槽()
  let 待删槽 = 槽列表.filter((槽) => 计划.槽id.includes(槽.id))
  if (待删槽.length !== 计划.槽id.length) throw new Error('要删除的数据库槽已不存在, 请刷新后重试')
  // 删记录之前先取下要删的缓存名 (记录删掉后就查不到了)
  let 待删缓存名 = (await 存储.读全部版本登记())
    .filter((登记) => 计划.版本.includes(登记.version))
    .map((登记) => ({ 版本: 登记.version, 缓存名: 登记.cacheName }))
  await 存储.提交事务([
    ...计划.版本.map((版本): 事务操作 => ({ 仓库: 'versions', 类型: '删除', 键: 版本 })),
    ...计划.槽id.map((槽id): 事务操作 => ({ 仓库: 'slots', 类型: '删除', 键: 槽id })),
  ])
  let 失败: string[] = []
  for (let { 版本, 缓存名 } of 待删缓存名) {
    try {
      await caches.delete(缓存名)
    } catch (错误) {
      失败.push(`删除版本 ${版本} 的缓存失败: ${错误 instanceof Error ? 错误.message : String(错误)}`)
    }
  }
  for (let 槽 of 待删槽) {
    try {
      await 删除槽数据库(槽.fileName)
    } catch (错误) {
      失败.push(`删除数据库文件 ${槽.fileName} 失败: ${错误 instanceof Error ? 错误.message : String(错误)}`)
    }
  }
  if (失败.length !== 0) throw new Error(`记录已删除, 但部分文件没能清理: ${失败.join('; ')}`)
}

/**
 * 收走没有槽记录引用的槽文件 (升级, 导入中途中断留下的). 存在升级日志时不处理, 日志里可能有暂存槽.
 * 只处理带本项目前缀的文件: 同 origin 的其他项目的槽文件, 以及无法判断归属的旧格式 slot-<uuid>.db 一律不碰
 */
export async function 清理孤立槽文件(存储: 离线存储, 项目标识: string): Promise<number> {
  if ((await 存储.读升级日志()) !== undefined) return 0
  let 已引用 = new Set((await 存储.读全部数据库槽()).map((槽) => 槽数据库名(槽.fileName)))
  let 数量 = 0
  for (let 库 of await indexedDB.databases()) {
    if (库.name === undefined || 是本项目槽文件名(项目标识, 库.name) === false || 已引用.has(库.name) === true) continue
    await 删除槽数据库(库.name)
    数量 += 1
  }
  return 数量
}

/** 回退前置检查: 通过时返回目标槽, 否则抛出带原因的错误. 也确认版本缓存仍在, 数据库文件非空 (空文件会被当成新库悄悄创建) */
export async function 检查回退前置(存储: 离线存储, 槽id: string): Promise<{ 槽: 数据库槽; 指针: 当前指针 }> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) throw new Error('尚未安装任何版本')
  let 槽 = await 存储.读数据库槽(槽id)
  let 登记列表 = await 存储.读全部版本登记()
  let 原因 = 检查可回退(
    槽,
    指针,
    登记列表.map((登记) => 登记.version),
  )
  if (原因 !== undefined || 槽 === undefined) throw new Error(原因 ?? '数据库槽不存在')
  let 目标登记 = 登记列表.find((登记) => 登记.version === 槽.version)
  if (目标登记 === undefined) throw new Error(`版本 ${槽.version} 没有登记`)
  if ((await caches.has(目标登记.cacheName)) === false)
    throw new Error(`版本 ${槽.version} 的缓存已缺失, 无法回退, 请用离线安装包修复`)
  if ((await 读取槽数据库大小(槽.fileName)) === 0)
    throw new Error('该数据库槽的文件是空的 (版本从未用它启动过), 不能切换')
  return { 槽, 指针 }
}

/**
 * 切换当前指针到目标槽 (新指针的 switchedAt 是新的令牌代数), 提交前再核对指针没有变化.
 * 当前槽原样保留, 不复制数据
 */
export async function 提交回退(存储: 离线存储, 槽: 数据库槽, 原指针: 当前指针): Promise<void> {
  let 现指针 = await 存储.读当前指针()
  if (现指针?.version !== 原指针.version || 现指针.slotId !== 原指针.slotId)
    throw new Error('提交前当前指针已变化, 放弃回退')
  await 存储.提交事务([
    {
      仓库: 'kv',
      类型: '写入',
      键: 框架库键.当前指针,
      值: { version: 槽.version, slotId: 槽.id, switchedAt: Date.now() },
    },
  ])
}
