import { deepStrictEqual } from 'node:assert/strict'
import { 行为, 观察, type 提交步骤附件, type 需求测试上下文 } from '../../../src/model/test-requirement'
import type { 静态站点服务 } from './offline-test-server'

// 离线版本流程的公共部分: 流程状态必须带着静态站点服务, 任何步骤失败都先关掉服务再抛出 (需求测试框架没有流程失败时的清理回调)

// 流程过程中创建的外部资源 (浏览器进程, 临时目录, git worktree 等) 登记在这里: 流程成功收尾或任何步骤失败时统一清理.
// 清理按登记的相反顺序执行, 单个清理失败不影响其余, 全部执行完后再把失败汇总抛出
let 清理表 = new Map<symbol, { 名称: string; 清理: () => Promise<void> }>()

export function 登记清理(名称: string, 清理: () => Promise<void>): () => void {
  let 键 = Symbol(名称)
  清理表.set(键, { 名称, 清理 })
  return (): void => void 清理表.delete(键)
}

export async function 执行全部清理(): Promise<void> {
  let 错误们: unknown[] = []
  for (let [键, 项] of [...清理表.entries()].reverse()) {
    清理表.delete(键)
    try {
      await 项.清理()
    } catch (错误) {
      错误们.push(new Error(`清理 ${项.名称} 失败`, { cause: 错误 }))
    }
  }
  if (错误们.length > 0) throw new AggregateError(错误们, '流程清理失败')
}

// 进程异常退出时 (同步阶段) 无法再等异步清理: 清理函数里的同步部分 (杀进程, 删目录) 已经足够, 这里尽力触发
process.once('exit', (): void => {
  for (let 项 of 清理表.values()) void 项.清理().catch((): void => undefined)
})

export type 离线流程状态 = 需求测试上下文 & { 服务: 静态站点服务 }

export function 离线行为<状态 extends 离线流程状态>(
  描述: string,
  迁移: (当前状态: 状态, 提交附件: 提交步骤附件) => Promise<状态>,
): 行为<状态> {
  return new 行为<状态>(描述, async (当前状态, 提交附件): Promise<状态> => {
    try {
      return await 迁移(当前状态, 提交附件)
    } catch (错误) {
      await 当前状态.服务.关闭()
      await 执行全部清理().catch((清理错误: unknown): void => console.error('流程失败后的清理也失败了', 清理错误))
      throw 错误
    }
  })
}

/** 最后一个观察传 收尾: true, 无论成败都关掉服务 */
export function 离线观察<状态 extends 离线流程状态>(
  描述: string,
  验证: (当前状态: Readonly<状态>, 提交附件: 提交步骤附件) => Promise<void>,
  选项?: { 收尾?: boolean },
): 观察<状态> {
  return new 观察<状态>(描述, async (当前状态, 提交附件): Promise<void> => {
    try {
      await 验证(当前状态, 提交附件)
      if (选项?.收尾 === true) {
        await 当前状态.服务.关闭()
        await 执行全部清理()
      }
    } catch (错误) {
      await 当前状态.服务.关闭()
      await 执行全部清理().catch((清理错误: unknown): void => console.error('流程失败后的清理也失败了', 清理错误))
      throw 错误
    }
  })
}

/** 严格相等断言, 并把预期值和实际值写进步骤报告 */
export function 核对(提交附件: 提交步骤附件, 标题: string, 实际: unknown, 预期: unknown): void {
  deepStrictEqual(实际, 预期, 标题)
  提交附件([{ 类型: '文本', 内容: `${标题}\n预期 ${JSON.stringify(预期)}\n实际 ${JSON.stringify(实际)}` }], {
    并入上一组: true,
  })
}
