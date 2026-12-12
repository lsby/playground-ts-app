import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 版本号模式, 版本目录 } from '../../../src/model/offline-version/offline-version'
import { 网站发布错误, 获取平台配置, 读取网站配置 } from '../web-config'
import { 读取离线配置 } from './build-offline'
import { 报告工具错误, 解析命名参数 } from './cli-args'
import { 写入安装包文件, 存档文件路径, 打包版本目录 } from './package-core'

function 唯一版本(产物目录: string): string {
  let 版本列表 = path.join(产物目录, 'v')
  if (fs.existsSync(版本列表) === false) throw new 网站发布错误(`找不到 ${版本列表}, 请先构建离线网站`)
  let 全部 = fs.readdirSync(版本列表)
  let 唯一 = 全部[0]
  if (全部.length !== 1 || 唯一 === undefined) throw new 网站发布错误('产物目录下不止一个版本, 请用 --version 指定')
  return 唯一
}

// 用法: pwa:package -- --platform <oss|github-pages> [--version <版本号>] [--out <文件>]
function 打包(): void {
  let 参数 = 解析命名参数(process.argv.slice(2), { '--platform': true, '--version': false, '--out': false })
  let 平台 = z.enum(['oss', 'github-pages']).parse(参数.get('--platform'))
  let 配置 = 读取网站配置()
  if (配置.ENABLE_OFFLINE === false) throw new 网站发布错误('ENABLE_OFFLINE 为 false, 未启用离线版本')
  let 离线配置 = 读取离线配置(配置)
  let 产物目录 = 获取平台配置(平台, 配置).产物目录
  let 版本目录路径 = (版本: string): string => path.join(产物目录, 版本目录(版本号模式.parse(版本)))
  let 目录版本 = 参数.get('--version') ?? 唯一版本(产物目录)
  let 目录 = 版本目录路径(目录版本)
  if (fs.existsSync(目录) === false) throw new 网站发布错误(`找不到版本目录 ${目录}, 请先构建离线网站`)
  let { 版本, 字节 } = 打包版本目录(目录, 项目标识, 离线配置.公钥列表)
  let 目标 = path.resolve(参数.get('--out') ?? 存档文件路径(版本, 平台))
  写入安装包文件(目标, 字节)
  console.log(`已打出离线安装包 (版本 ${版本}, 平台 ${平台}, ${字节.length.toString()} 字节): ${目标}`)
}

try {
  打包()
} catch (错误: unknown) {
  报告工具错误(错误)
}
