import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { 项目标识 } from '../../src/app/meta-info'
import { 版本目录 } from '../../src/model/offline-version/offline-version'
import { Parcel基础参数, 纯前端生产环境文件 } from '../task/model/task-common'
import { 命令, 执行任务 } from '../task/model/task-runner'
import { 构建任务表 } from '../task/taskfile/taskfile-build'
import { 生成任务表 } from '../task/taskfile/taskfile-generate'
import { 质量任务表 } from '../task/taskfile/taskfile-quality'
import {
  固定启动器位置,
  外壳构建目录,
  外壳源码入口,
  检查产物不含私钥,
  离线暂存目录,
  组装离线产物,
  计算初始数据库文件名,
  读取包版本号,
  读取离线配置,
  验证离线产物,
} from './offline/build-offline'
import { 独立壳输出文件列表, 确保独立运行壳已编译 } from './offline/build-standalone-shells'
import { 存档离线安装包 } from './offline/package-core'
import { 写入发布信息, 创建发布信息, 发布信息文件名, 发布信息模式 } from './release-info'
import { 公共路径模式, 网站发布错误, 网站项目根目录, 读取网站配置, type 网站配置 } from './web-config'

let 网站构建信息模式 = z
  .object({ schemaVersion: z.literal(1), publicPath: 公共路径模式, gitCommit: 发布信息模式.shape.gitCommit })
  .strict()

async function 构建业务应用(业务公共路径: string, 业务环境变量: Record<string, string> = {}): Promise<void> {
  await 执行任务(
    {
      ...生成任务表,
      ...质量任务表,
      ...构建任务表,
      'bundle:web-no-scope-hoist': {
        ...构建任务表['bundle:web-no-scope-hoist'],
        环境变量: 业务环境变量,
        运行: 命令(
          'parcel',
          ...Parcel基础参数,
          '--no-scope-hoist',
          '--dist-dir',
          'dist/src/web',
          '--public-url',
          业务公共路径,
        ),
      },
    },
    'build:web:pure-frontend:raw',
    { 环境文件: 纯前端生产环境文件 },
  )
}

export async function 构建网站(公共路径: string, 产物目录: string): Promise<void> {
  公共路径模式.parse(公共路径)
  创建发布信息(网站项目根目录, 纯前端生产环境文件)
  let 配置 = 读取网站配置()
  if (配置.ENABLE_OFFLINE === true) {
    await 构建离线网站(公共路径, 产物目录, 配置)
    return
  }
  await 构建业务应用(公共路径)
  let 原目录 = path.join(网站项目根目录, 'dist/src/web')
  let 发布信息 = 创建发布信息(网站项目根目录, 纯前端生产环境文件)
  写入发布信息(原目录, 发布信息)
  fs.writeFileSync(
    path.join(原目录, 'website-build.json'),
    `${JSON.stringify(网站构建信息模式.parse({ schemaVersion: 1, publicPath: 公共路径, gitCommit: 发布信息.gitCommit }), null, 2)}\n`,
  )
  await 复制网站产物(原目录, 产物目录)
}

async function 构建离线网站(公共路径: string, 产物目录: string, 配置: 网站配置): Promise<void> {
  // 仅在启用离线 PWA 机制 (ENABLE_OFFLINE === true) 时本地编译并打包独立运行壳; 提前校验并构建以便缺 Zig 时尽早报错
  确保独立运行壳已编译()
  let 离线配置 = 读取离线配置(配置)
  let 版本 = 读取包版本号()
  let 初始数据库文件名 = 计算初始数据库文件名()
  // 业务代码里的离线管理器 (检查更新) 要验签 versions.json, 需要和外壳相同的公钥列表; 公钥是公开信息
  await 构建业务应用(`${公共路径}${版本目录(版本)}`, { OFFLINE_SIGNING_PUBLIC_KEYS: 离线配置.公钥列表.join(',') })
  await fs.promises.rm(外壳构建目录, { recursive: true, force: true })
  await 执行任务(
    {
      'bundle:offline-shell': {
        说明: '打包离线版本外壳 (引导页, 恢复页, 启动器)',
        // 公钥是公开信息, 可以注入前端; 私钥绝不通过环境变量传给 Parcel
        环境变量: {
          OFFLINE_SIGNING_PUBLIC_KEYS: 离线配置.公钥列表.join(','),
          OFFLINE_INITIAL_DB_FILE: 初始数据库文件名,
        },
        运行: 命令(
          'parcel',
          'build',
          '--no-autoinstall',
          '--no-cache',
          '--no-source-maps',
          外壳源码入口,
          '--dist-dir',
          path.relative(网站项目根目录, 外壳构建目录),
          '--public-url',
          公共路径,
        ),
      },
    },
    'bundle:offline-shell',
    { 环境文件: 纯前端生产环境文件 },
  )
  固定启动器位置(外壳构建目录, 公共路径)
  let 发布信息 = 创建发布信息(网站项目根目录, 纯前端生产环境文件)
  await 组装离线产物({
    业务目录: path.join(网站项目根目录, 'dist/src/web'),
    外壳目录: 外壳构建目录,
    暂存目录: 离线暂存目录,
    版本,
    gitCommit: 发布信息.gitCommit,
    配置: 离线配置,
    要求独立壳: true,
    独立壳文件列表: 独立壳输出文件列表,
  })
  写入发布信息(离线暂存目录, 发布信息)
  fs.writeFileSync(
    path.join(离线暂存目录, 'website-build.json'),
    `${JSON.stringify(网站构建信息模式.parse({ schemaVersion: 1, publicPath: 公共路径, gitCommit: 发布信息.gitCommit }), null, 2)}\n`,
  )
  检查产物不含私钥(离线暂存目录, 离线配置.私钥)
  验证离线产物(离线暂存目录, 离线配置.公钥列表)
  // 存档放在 dist/offline-packages (不在任何平台产物目录内), 不会被上传
  let 存档文件 = 存档离线安装包(离线暂存目录, 版本, 项目标识, path.basename(产物目录), 离线配置.公钥列表)
  console.log(`离线安装包已存档: ${存档文件}`)
  await 复制网站产物(离线暂存目录, 产物目录)
  await fs.promises.rm(离线暂存目录, { recursive: true, force: true })
  await fs.promises.rm(外壳构建目录, { recursive: true, force: true })
}

export async function 复制网站产物(原目录: string, 目标目录: string): Promise<void> {
  let 发布目录 = path.join(网站项目根目录, 'dist/web-publish')
  if (path.dirname(目标目录) !== 发布目录) throw new 网站发布错误('网站产物目录必须直接位于 dist/web-publish')
  await fs.promises.rm(目标目录, { recursive: true, force: true })
  await fs.promises.cp(原目录, 目标目录, { recursive: true })
}

export function 验证网站产物(公共路径: string, 产物目录: string): void {
  let 当前发布信息 = 创建发布信息(网站项目根目录, 纯前端生产环境文件)
  if (当前发布信息.gitDirty === true) throw new 网站发布错误('上传已有产物要求 Git 工作区和暂存区干净')
  if (fs.existsSync(path.join(产物目录, 'index.html')) === false) throw new 网站发布错误('缺少网站首页，请先构建')
  let 配置 = 读取网站配置()
  if (配置.ENABLE_OFFLINE === true) 验证离线产物(产物目录, 读取离线配置(配置).公钥列表)
  let 发布信息 = 发布信息模式.parse(JSON.parse(fs.readFileSync(path.join(产物目录, 发布信息文件名), 'utf8')))
  let 构建信息 = 网站构建信息模式.parse(JSON.parse(fs.readFileSync(path.join(产物目录, 'website-build.json'), 'utf8')))
  if (
    发布信息.gitDirty === true ||
    发布信息.gitCommit !== 当前发布信息.gitCommit ||
    构建信息.gitCommit !== 当前发布信息.gitCommit ||
    构建信息.publicPath !== 公共路径
  )
    throw new 网站发布错误('网站产物的 Git 提交或公共路径不一致，请重新构建')
}

export function 获取网站文件(目录: string): string[] {
  let 文件: string[] = []
  for (let 项 of fs.readdirSync(目录, { withFileTypes: true })) {
    let 绝对路径 = path.join(目录, 项.name)
    if (项.isSymbolicLink() === true || 项.name.startsWith('.') === true)
      throw new 网站发布错误('网站产物禁止包含符号链接或隐藏文件')
    if (项.isDirectory() === true) 文件.push(...获取网站文件(绝对路径))
    else if (项.isFile() === true) 文件.push(绝对路径)
    else throw new 网站发布错误('网站产物包含非普通文件')
  }
  return 文件
}
