import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { 网站项目根目录 } from '../../../scripts/public/web-config'
import { 测试公共路径, 测试构建根目录, 获得主密钥 } from './offline-test-build'
import { 登记清理 } from './offline-test-flow'

// 启动器兼容测试用: 从某个 git 提交构建 "旧版启动器和外壳 + 旧业务版本".
// 做法: git archive 把那个提交的源码导出到临时目录, node_modules 用符号链接指向当前仓库的 (依赖版本由锁文件决定, 两边一致),
// 然后在临时目录里用 *那个提交自己的* 构建脚本打包和组装 (见 旧版构建驱动脚本). 全程不碰当前仓库的工作区, 结束后删除临时目录

/**
 * 参与兼容测试的旧启动器提交. 以后每发布一个启动器版本 (启动器或外壳有改动并发布), 就把发布时的提交加进来,
 * 测试会对每个提交各跑一遍 "旧版安装并留下数据 -> 换成当前代码的新启动器 -> 数据仍可用" 的流程.
 * eddae3b: 离线框架第一次合进 master. 它的业务打包没有注入公钥 (后来修掉的 bug), 旧版里的检查更新会报错, 属于旧版本自身的问题, 本测试不使用
 */
export let 旧启动器提交们: readonly string[] = ['eddae3b']

// 在旧提交的目录里运行的脚本: 只依赖那个提交里的构建模块, 和 offline-test-build.ts 的流程一致 (只跑 Parcel, 不跑生成和检查步骤)
let 旧版构建驱动脚本 = `
import fs from 'node:fs'
import path from 'node:path'
import { 固定启动器位置, 外壳源码入口, 组装离线产物, 计算初始数据库文件名, 验证离线产物 } from './scripts/public/offline/build-offline'
import { Parcel基础参数, 纯前端生产环境文件 } from './scripts/task/model/task-common'
import { 命令, 执行任务 } from './scripts/task/model/task-runner'

let 配置 = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
let 根 = process.cwd()
let 相对 = (目录) => path.relative(根, 目录)

async function 运行Parcel(任务名, 参数, 环境变量) {
  await 执行任务({ [任务名]: { 说明: 任务名, 环境变量, 运行: 命令('parcel', ...参数) } }, 任务名, { 环境文件: 纯前端生产环境文件 })
}

// 外壳 (引导页, 恢复页, 升级页, 启动器): 公钥列表和初始数据库文件名构建时注入
let 外壳目录 = path.join(配置.输出根, 'shell')
fs.rmSync(外壳目录, { recursive: true, force: true })
await 运行Parcel('bundle:legacy-shell', ['build', '--no-autoinstall', '--no-cache', '--no-source-maps', 外壳源码入口, '--dist-dir', 相对(外壳目录), '--public-url', 配置.公共路径], {
  OFFLINE_SIGNING_PUBLIC_KEYS: 配置.公钥,
  OFFLINE_INITIAL_DB_FILE: 计算初始数据库文件名(),
})
固定启动器位置(外壳目录, 配置.公共路径)

for (let 版本 of 配置.版本们) {
  // 旧提交的业务打包没有注入公钥 (与它当时的正式构建一致, 不做修正)
  let 业务目录 = path.join(配置.输出根, 'biz-' + 版本)
  fs.rmSync(业务目录, { recursive: true, force: true })
  await 运行Parcel('bundle:legacy-biz-' + 版本, [...Parcel基础参数, '--no-scope-hoist', '--dist-dir', 相对(业务目录), '--public-url', 配置.公共路径 + 'v/' + 版本 + '/'], {})
  let 站点目录 = path.join(配置.输出根, 'site-' + 版本)
  await 组装离线产物({
    业务目录,
    外壳目录,
    暂存目录: 站点目录,
    版本,
    gitCommit: 'legacy-' + 配置.提交,
    配置: { 私钥: 配置.私钥, 公钥列表: [配置.公钥] },
  })
  验证离线产物(站点目录, [配置.公钥])
}
`

export type 旧版站点们 = { 提交: string; 站点: Record<string, string>; 输出根: string }

function 提交名(提交: string): string {
  return execFileSync('git', ['rev-parse', '--short', `${提交}^{commit}`], {
    cwd: 网站项目根目录,
    encoding: 'utf8',
  }).trim()
}

async function 运行子进程(命令行: string, 参数: string[], 选项: { cwd: string; 描述: string }): Promise<void> {
  await new Promise<void>((完成, 失败): void => {
    let 输出: string[] = []
    let 子进程 = spawn(命令行, 参数, {
      cwd: 选项.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    })
    子进程.stdout.on('data', (块: Buffer): void => void 输出.push(块.toString('utf8')))
    子进程.stderr.on('data', (块: Buffer): void => void 输出.push(块.toString('utf8')))
    子进程.once('error', 失败)
    子进程.once('close', (退出码): void => {
      if (退出码 === 0) 完成()
      else 失败(new Error(`${选项.描述}失败 (退出码 ${String(退出码)}):\n${输出.join('').slice(-4000)}`))
    })
  })
}

/**
 * 构建旧提交的站点: 同一套旧外壳, 每个版本号各一份站点目录 (每个站点只含该版本). 签名用本进程的主密钥,
 * 所以新启动器 (公钥列表同样来自主密钥) 能验证旧启动器留下的登记
 */
export async function 构建旧版站点们(提交: string, 版本们: string[]): Promise<旧版站点们> {
  let 短提交 = 提交名(提交)
  let 临时根 = fs.mkdtempSync(path.join(os.tmpdir(), `offline-legacy-${短提交}-`))
  let 取消登记 = 登记清理(`删除旧提交源码目录 ${临时根}`, (): Promise<void> => {
    fs.rmSync(临时根, { recursive: true, force: true })
    return Promise.resolve()
  })
  try {
    let 源码目录 = path.join(临时根, 'src-tree')
    fs.mkdirSync(源码目录)
    // git archive | tar -x: 只导出文件, 不产生 worktree 和分支
    let 归档 = path.join(临时根, 'tree.tar')
    execFileSync('git', ['archive', '--format=tar', '-o', 归档, 短提交], { cwd: 网站项目根目录 })
    execFileSync('tar', ['-xf', 归档, '-C', 源码目录])
    fs.rmSync(归档)
    fs.symlinkSync(
      path.join(网站项目根目录, 'node_modules'),
      path.join(源码目录, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    let 输出根 = path.join(测试构建根目录, `legacy-${短提交}`)
    fs.rmSync(输出根, { recursive: true, force: true })
    fs.mkdirSync(输出根, { recursive: true })
    let 配置文件 = path.join(临时根, 'legacy-build-config.json')
    let 密钥 = 获得主密钥()
    fs.writeFileSync(
      配置文件,
      JSON.stringify({ 输出根, 公共路径: 测试公共路径, 公钥: 密钥.公钥, 私钥: 密钥.私钥, 版本们, 提交: 短提交 }),
      'utf8',
    )
    let 驱动 = path.join(源码目录, '_legacy-build-driver.ts')
    fs.writeFileSync(驱动, 旧版构建驱动脚本, 'utf8')
    await 运行子进程(process.execPath, ['--import', 'tsx', 驱动, 配置文件], {
      cwd: 源码目录,
      描述: `用提交 ${短提交} 构建旧版站点`,
    })
    let 站点: Record<string, string> = {}
    for (let 版本 of 版本们) 站点[版本] = path.join(输出根, `site-${版本}`)
    return { 提交, 站点, 输出根 }
  } finally {
    // 源码目录用完立刻删除 (构建输出在 test-outputs 下, 不在临时目录里)
    fs.rmSync(临时根, { recursive: true, force: true })
    取消登记()
  }
}
