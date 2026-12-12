import { deepStrictEqual } from 'node:assert/strict'
import { 行为, 观察, type 提交步骤附件, type 需求测试上下文 } from '../../../src/model/test-requirement'
import type { 静态站点服务 } from './offline-test-server'

// 离线版本流程的公共部分: 流程状态必须带着静态站点服务, 任何步骤失败都先关掉服务再抛出 (需求测试框架没有流程失败时的清理回调)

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
      if (选项?.收尾 === true) await 当前状态.服务.关闭()
    } catch (错误) {
      await 当前状态.服务.关闭()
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
