import { spawnSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { 网站发布错误, 网站项目根目录 } from '../web-config'
import { 独立壳构建目录 } from './build-offline'

type 壳编译目标 = { 名称: string; 输出文件: string; 参数: string[] }

let 源码路径 = path.join(网站项目根目录, 'scripts/public/offline/standalone-server/standalone-server.c')

let 全部目标: 壳编译目标[] = [
  {
    名称: 'win-x64',
    输出文件: 'standalone-server-win-x64.exe',
    参数: ['-lws2_32', '-lshell32', '-Os', '-s', '-Wall', '-Wextra'],
  },
  {
    名称: 'linux-x64',
    输出文件: 'standalone-server-linux-x64',
    参数: ['-target', 'x86_64-linux-musl', '-lpthread', '-Os', '-s', '-Wall', '-Wextra'],
  },
  {
    名称: 'macos-arm64',
    输出文件: 'standalone-server-macos-arm64',
    参数: ['-target', 'aarch64-macos', '-Os', '-s', '-Wall', '-Wextra'],
  },
]

function 查找Zig命令(): string {
  let 探测 = spawnSync('zig', ['version'], { encoding: 'utf8' })
  if (探测.status === 0) return 'zig'
  if (process.platform === 'win32') {
    let 本地应用数据 = process.env['LOCALAPPDATA']
    if (本地应用数据 !== undefined && 本地应用数据 !== '') {
      let 候选 = path.join(本地应用数据, 'Microsoft', 'WinGet', 'Links', 'zig.exe')
      if (fs.existsSync(候选) === true) return 候选
    }
  }
  throw new 网站发布错误('未找到 zig 命令，请先安装 Zig (例如 winget install -e --id zig.zig)')
}

function 主函数(): void {
  if (fs.existsSync(源码路径) === false) throw new 网站发布错误(`找不到服务器源码: ${源码路径}`)
  let 仅当前平台 = process.argv.includes('--current-only')
  let 目标列表 = 仅当前平台
    ? 全部目标.filter((项): boolean => {
        if (process.platform === 'win32') return 项.名称 === 'win-x64'
        if (process.platform === 'darwin') return 项.名称 === 'macos-arm64'
        return 项.名称 === 'linux-x64'
      })
    : 全部目标

  let zig = 查找Zig命令()
  fs.mkdirSync(独立壳构建目录, { recursive: true })

  for (let 目标 of 目标列表) {
    let 输出路径 = path.join(独立壳构建目录, 目标.输出文件)
    console.log(`正在编译独立运行壳 [${目标.名称}] -> ${输出路径}`)
    let 结果 = spawnSync(zig, ['cc', 源码路径, '-o', 输出路径, ...目标.参数], { stdio: 'inherit' })
    if (结果.status !== 0) throw new 网站发布错误(`编译独立运行壳失败: ${目标.名称}`)
    let 大小 = fs.statSync(输出路径).size
    console.log(`完成 [${目标.名称}]: ${大小} 字节`)
  }
}

主函数()
