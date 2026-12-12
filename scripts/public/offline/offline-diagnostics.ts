import fs from 'fs'
import path from 'path'
import { base64转字节, 完整性检查通过, 解析诊断包 } from '../../../src/model/offline-version/offline-maintenance'
import { 网站发布错误 } from '../web-config'
import { 报告工具错误, 解析命名参数 } from './cli-args'

function 格式化时间(毫秒: number): string {
  return new Date(毫秒).toISOString()
}

function 格式化大小(字节: number | null): string {
  return 字节 === null ? '未知' : `${(字节 / 1024 / 1024).toFixed(1)} MB`
}

// 用法: pwa:diagnostics -- --file <诊断包.json> [--export-db <输出.db>]
function 查看诊断包(): void {
  let 参数 = 解析命名参数(process.argv.slice(2), { '--file': true, '--export-db': false })
  let 诊断 = 解析诊断包(fs.readFileSync(path.resolve(参数.get('--file') ?? ''), 'utf8'))
  let 导出路径 = 参数.get('--export-db')

  console.log(`诊断包格式正确. 项目 ${诊断.project}, 生成于 ${格式化时间(诊断.generatedAt)}`)
  console.log('\n[环境]')
  console.log(`  浏览器: ${诊断.environment.userAgent}`)
  console.log(
    `  存储: 已用 ${格式化大小(诊断.environment.storageUsage)} / 配额 ${格式化大小(诊断.environment.storageQuota)}, 持久存储 ${诊断.environment.persisted === null ? '未知' : 诊断.environment.persisted ? '已授予' : '未授予'}`,
  )
  console.log(`  启动器: 协议 ${String(诊断.environment.launcherProtocol)}, 状态 ${诊断.environment.launcherState}`)

  console.log('\n[版本]')
  let 指针 = 诊断.currentPointer
  console.log(
    指针 === null
      ? '  当前指针: 无 (尚未安装)'
      : `  当前指针: 版本 ${指针.version}, 数据库槽 ${指针.slotId}, 切换于 ${格式化时间(指针.switchedAt)}`,
  )
  for (let 项 of 诊断.versions) {
    let 问题 = 项.cacheProblems.length === 0 ? '' : `, 问题: ${项.cacheProblems.join('; ')}`
    console.log(
      `  ${项.registration.version}: 缓存${项.cache}, 安装于 ${格式化时间(项.registration.installedAt)}${问题}`,
    )
  }
  console.log(`  数据库槽 ${诊断.slots.length.toString()} 个:`)
  for (let 槽 of 诊断.slots) console.log(`    ${槽.id} (版本 ${槽.version}, ${槽.reason}, ${格式化时间(槽.createdAt)})`)

  console.log('\n[升级]')
  let 升级 = 诊断.upgradeJournal
  if (升级 === null) console.log('  无进行中的升级日志')
  else {
    console.log(`  ${升级.fromVersion} -> ${升级.toVersion}, 阶段 ${升级.stage}, 开始于 ${格式化时间(升级.startedAt)}`)
    if (升级.failure !== null) console.log(`  失败 (${升级.failure.kind}): ${升级.failure.message}`)
  }

  console.log('\n[数据库]')
  if (诊断.database === null) console.log(`  不可用: ${诊断.databaseError ?? '未说明原因'}`)
  else {
    let 通过 = 完整性检查通过(诊断)
    console.log(`  完整性检查: ${通过 === true ? '通过' : `未通过 (${诊断.database.integrityCheck.join('; ')})`}`)
    console.log(
      `  表和索引 ${诊断.database.schema.length.toString()} 个, 迁移记录 ${诊断.database.migrations.length.toString()} 条`,
    )
    let 最后迁移 = 诊断.database.migrations.at(-1)
    if (最后迁移 !== undefined) console.log(`  最后一条迁移: ${String(最后迁移['migration_name'] ?? '未知')}`)
  }

  let 错误日志 = 诊断.runtimeLogs.filter((项): boolean => 项.level === 'error')
  console.log(
    `\n[运行日志] 共 ${诊断.runtimeLogs.length.toString()} 条, 错误 ${错误日志.length.toString()} 条. 最近的错误:`,
  )
  for (let 项 of 错误日志.slice(-10)) console.log(`  ${格式化时间(项.at)} [${项.source}] ${项.message}`)

  console.log(`\n[维护操作日志] 共 ${诊断.maintenanceLogs.length.toString()} 条`)
  for (let 项 of 诊断.maintenanceLogs.slice(-10))
    console.log(`  ${格式化时间(项.at)} ${项.operation} ${项.success ? '成功' : '失败'} ${项.detail}`)

  if (导出路径 !== undefined) {
    if (诊断.databaseFile === null) throw new 网站发布错误('诊断包没有附带数据库, 无法导出')
    let 目标 = path.resolve(导出路径)
    fs.mkdirSync(path.dirname(目标), { recursive: true })
    fs.writeFileSync(目标, base64转字节(诊断.databaseFile.data))
    console.log(`\n已导出数据库 (槽 ${诊断.databaseFile.slotId}): ${目标}`)
  } else if (诊断.databaseFile !== null) console.log('\n诊断包附带了数据库, 加 --export-db <路径> 可导出为 .db 文件')
}

try {
  查看诊断包()
} catch (错误: unknown) {
  报告工具错误(错误)
}
