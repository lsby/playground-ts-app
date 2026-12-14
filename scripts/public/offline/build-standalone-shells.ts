import { spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { 独立平台列表, 独立程序平台 } from '../../../src/model/offline-version/standalone-archive'
import { 网站发布错误, 网站项目根目录 } from '../web-config'
import { 独立壳构建目录 } from './build-offline'

type 壳编译目标 = { 名称: 独立程序平台; 输出文件: string; 参数: string[] }

let 源码路径 = path.join(网站项目根目录, 'scripts/public/offline/standalone-server/standalone-server.c')
// 缓存元数据放在独立壳产物目录外, 避免污染 dist/standalone-shells/
let 缓存元数据路径 = path.join(网站项目根目录, 'dist/standalone-shells-cache.json')

let 平台编译参数表: Record<独立程序平台, string[]> = {
  'win-x64': ['-target', 'x86_64-windows-gnu', '-lws2_32', '-lshell32', '-Os', '-s', '-Wall', '-Wextra'],
  'linux-x64': ['-target', 'x86_64-linux-musl', '-lpthread', '-Os', '-s', '-Wall', '-Wextra'],
  'macos-arm64': ['-target', 'aarch64-macos', '-Os', '-s', '-Wall', '-Wextra'],
}

let 全部目标: 壳编译目标[] = 独立平台列表.map(
  (项): 壳编译目标 => ({ 名称: 项.平台, 输出文件: 项.壳文件名, 参数: 平台编译参数表[项.平台] }),
)

export let 独立壳输出文件列表: string[] = 全部目标.map((项): string => 项.输出文件)

function 查找Zig命令(): { 命令: string; 版本: string } {
  let 探测 = spawnSync('zig', ['version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (探测.status === 0) return { 命令: 'zig', 版本: 探测.stdout.trim() }
  if (process.platform === 'win32') {
    let 本地应用数据 = process.env['LOCALAPPDATA']
    if (本地应用数据 !== undefined && 本地应用数据 !== '') {
      let 候选 = path.join(本地应用数据, 'Microsoft', 'WinGet', 'Links', 'zig.exe')
      if (fs.existsSync(候选) === true) {
        let 候选探测 = spawnSync(候选, ['version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        if (候选探测.status === 0) return { 命令: 候选, 版本: 候选探测.stdout.trim() }
      }
    }
  }
  throw new 网站发布错误('未找到 zig 命令，请先安装 Zig (例如 winget install -e --id zig.zig)')
}

function 解析当前平台(): 独立程序平台 {
  if (process.platform === 'win32' && process.arch === 'x64') return 'win-x64'
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'macos-arm64'
  if (process.platform === 'linux' && process.arch === 'x64') return 'linux-x64'
  throw new 网站发布错误(`--current-only 暂不支持当前宿主平台架构: ${process.platform}/${process.arch}`)
}

function 过滤目标列表(仅当前平台: boolean): 壳编译目标[] {
  if (仅当前平台 === false) return 全部目标
  let 当前平台 = 解析当前平台()
  return 全部目标.filter((项): boolean => 项.名称 === 当前平台)
}

function 计算编译签名(源码哈希: string, 目标: 壳编译目标, zig版本: string): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ 源码哈希, 名称: 目标.名称, 参数: 目标.参数, zig版本 }))
    .digest('hex')
}

function 读取缓存签名表(): Record<string, string> {
  if (fs.existsSync(缓存元数据路径) === false) return {}
  try {
    let 解析: unknown = JSON.parse(fs.readFileSync(缓存元数据路径, 'utf8'))
    if (typeof 解析 !== 'object' || 解析 === null || Array.isArray(解析)) return {}
    let 结果: Record<string, string> = {}
    for (let [键, 值] of Object.entries(解析)) {
      if (typeof 值 === 'string') 结果[键] = 值
    }
    return 结果
  } catch {
    return {}
  }
}

export function 确保独立运行壳已编译(选项?: { 仅当前平台?: boolean; 强制编译?: boolean }): void {
  if (fs.existsSync(源码路径) === false) throw new 网站发布错误(`找不到服务器源码: ${源码路径}`)
  let 仅当前平台 = 选项?.仅当前平台 === true
  let 强制编译 = 选项?.强制编译 === true
  let 目标列表 = 过滤目标列表(仅当前平台)
  let zig = 查找Zig命令()
  let 源码哈希 = crypto.createHash('sha256').update(fs.readFileSync(源码路径)).digest('hex')
  let 缓存签名表 = 读取缓存签名表()

  let 待编译列表 = 目标列表.filter((目标): boolean => {
    if (强制编译 === true) return true
    let 输出路径 = path.join(独立壳构建目录, 目标.输出文件)
    if (fs.existsSync(输出路径) === false || fs.statSync(输出路径).size === 0) return true
    return 缓存签名表[目标.名称] !== 计算编译签名(源码哈希, 目标, zig.版本)
  })
  if (待编译列表.length === 0) {
    console.log('独立运行壳已是最新，跳过编译')
    return
  }

  fs.mkdirSync(独立壳构建目录, { recursive: true })

  for (let 目标 of 待编译列表) {
    let 输出路径 = path.join(独立壳构建目录, 目标.输出文件)
    console.log(`正在编译独立运行壳 [${目标.名称}] -> ${输出路径}`)
    let 结果 = spawnSync(zig.命令, ['cc', 源码路径, '-o', 输出路径, ...目标.参数], {
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    if (结果.status !== 0) throw new 网站发布错误(`编译独立运行壳失败: ${目标.名称}`)
    let 大小 = fs.statSync(输出路径).size
    console.log(`完成 [${目标.名称}]: ${大小} 字节`)
    缓存签名表[目标.名称] = 计算编译签名(源码哈希, 目标, zig.版本)
  }
  fs.mkdirSync(path.dirname(缓存元数据路径), { recursive: true })
  fs.writeFileSync(缓存元数据路径, `${JSON.stringify(缓存签名表, null, 2)}\n`)
}

function 主函数(): void {
  let 仅当前平台 = process.argv.includes('--current-only')
  let 强制编译 = process.argv.includes('--force')
  确保独立运行壳已编译({ 仅当前平台, 强制编译 })
}

let 当前文件路径 = fileURLToPath(import.meta.url)
let 入口文件路径 = process.argv[1]
if (入口文件路径 !== undefined && path.resolve(入口文件路径) === path.resolve(当前文件路径)) {
  主函数()
}
