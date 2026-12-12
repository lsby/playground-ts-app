import { z } from 'zod'
import { 网站发布错误 } from '../web-config'

// 解析 --名称 值 形式的参数. 名称表中 true 表示必填, false 表示可选; 不接受未声明的参数和重复参数
export function 解析命名参数(参数列表: string[], 名称表: Record<string, boolean>): Map<string, string> {
  let 参数 = 参数列表.filter((值): boolean => 值 !== '--')
  let 结果 = new Map<string, string>()
  for (let 序号 = 0; 序号 < 参数.length; 序号 += 2) {
    let 名称 = 参数[序号]
    let 值 = 参数[序号 + 1]
    if (名称 === undefined || 名称.startsWith('--') === false || 名称 in 名称表 === false || 值 === undefined)
      throw new 网站发布错误(`参数错误, 仅支持: ${Object.keys(名称表).join(' ')} (每项后跟一个值)`)
    if (结果.has(名称) === true) throw new 网站发布错误(`参数重复: ${名称}`)
    结果.set(名称, 值)
  }
  for (let [名称, 必填] of Object.entries(名称表)) {
    if (必填 === true && 结果.has(名称) === false) throw new 网站发布错误(`缺少参数 ${名称}`)
  }
  return 结果
}

// 工具类任务的错误输出: 给出具体原因 (错误消息不含密钥内容)
export function 报告工具错误(错误: unknown): void {
  if (错误 instanceof z.ZodError)
    console.error(`格式错误: ${错误.issues.map((项): string => `${项.path.join('.')} ${项.message}`).join('; ')}`)
  else if (错误 instanceof Error) console.error(错误.message)
  else console.error('任务失败')
  process.exitCode = 1
}
