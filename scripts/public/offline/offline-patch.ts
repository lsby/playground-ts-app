import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 补丁类型模式 } from '../../../src/model/offline-version/offline-maintenance'
import { 版本号模式 } from '../../../src/model/offline-version/offline-version'
import { 网站发布错误, 读取网站配置 } from '../web-config'
import { 读取离线配置 } from './build-offline'
import { 报告工具错误, 解析命名参数 } from './cli-args'
import { 签发补丁文本 } from './patch-core'

// 补丁描述文件 (JSON). codeFile 相对描述文件所在目录
let 补丁描述模式 = z
  .object({
    id: z.string().min(1).optional(),
    description: z.string().min(1),
    versions: z.array(版本号模式).min(1),
    latestMigration: z.string().min(1).nullable(),
    kind: 补丁类型模式,
    codeFile: z.string().min(1),
  })
  .strict()

// 用法: pwa:patch -- --desc <描述文件.json> --out <补丁文件>
function 生成补丁(): void {
  let 参数 = 解析命名参数(process.argv.slice(2), { '--desc': true, '--out': true })
  let 描述文件 = path.resolve(参数.get('--desc') ?? '')
  let 输出文件 = path.resolve(参数.get('--out') ?? '')
  let 描述 = 补丁描述模式.parse(JSON.parse(fs.readFileSync(描述文件, 'utf8')))
  let 代码 = fs.readFileSync(path.resolve(path.dirname(描述文件), 描述.codeFile), 'utf8')
  let 配置 = 读取网站配置()
  if (配置.ENABLE_OFFLINE === false) throw new 网站发布错误('ENABLE_OFFLINE 为 false, 未启用离线版本')
  let 离线配置 = 读取离线配置(配置)
  let 补丁id = 描述.id ?? crypto.randomUUID()
  let 文本 = 签发补丁文本(
    {
      schemaVersion: 1,
      project: 项目标识,
      patchId: 补丁id,
      createdAt: Date.now(),
      description: 描述.description,
      applicable: { versions: 描述.versions, latestMigration: 描述.latestMigration },
      kind: 描述.kind,
      code: 代码,
    },
    离线配置.私钥,
    离线配置.公钥列表,
  )
  fs.mkdirSync(path.dirname(输出文件), { recursive: true })
  fs.writeFileSync(输出文件, 文本, 'utf8')
  console.log(`已签发补丁 ${补丁id} (适用版本 ${描述.versions.join(', ')}, 类型 ${描述.kind}): ${输出文件}`)
}

try {
  生成补丁()
} catch (错误: unknown) {
  报告工具错误(错误)
}
