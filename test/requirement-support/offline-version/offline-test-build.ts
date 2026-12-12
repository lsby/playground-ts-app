import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  固定启动器位置,
  外壳源码入口,
  组装离线产物,
  计算初始数据库文件名,
  读取迁移列表,
  验证离线产物,
} from '../../../scripts/public/offline/build-offline'
import { 打包版本目录 } from '../../../scripts/public/offline/package-core'
import { 签发补丁文本 } from '../../../scripts/public/offline/patch-core'
import { 生成签名密钥对, 签名, 签名密钥对 } from '../../../scripts/public/offline/signing'
import { 网站项目根目录 } from '../../../scripts/public/web-config'
import { Parcel基础参数, 纯前端生产环境文件 } from '../../../scripts/task/model/task-common'
import { 命令, 执行任务 } from '../../../scripts/task/model/task-runner'
import { 项目标识 } from '../../../src/app/meta-info'
import type { 补丁载荷 } from '../../../src/model/offline-version/offline-maintenance'
import { 版本清单模式, 版本目录, type 版本号, type 版本清单 } from '../../../src/model/offline-version/offline-version'
import { 前置钩子脚本, 崩溃钩子服务 } from './offline-test-hook'

// 需求测试专用的离线站点构建. 与正式入口 构建网站 的区别: 不跑 tidy:all 和任何生成步骤 (它们会改仓库文件),
// 只执行 Parcel 打包这一个叶子任务, 再复用 build-offline.ts 的启动器定位, 组装, 签名与校验.
// 密钥只在内存里生成 (同一进程内共用), 构建结果缓存在 test-outputs/ 下, 同一进程内每种产物只构建一次

export let 测试公共路径 = '/offline-test/'
export let 测试构建根目录 = path.join(网站项目根目录, 'test-outputs/offline-version')
// 供失败迁移变体使用: 只要 user 表里有数据, 这条迁移就必然失败 (主键冲突); 空库则能通过, 方便验证 "用空数据库升级"
export let 失败迁移名 = '99999999999999_offline_test_fail'
let 失败迁移SQL =
  'CREATE TABLE "offline_test_guard" ("x" INTEGER NOT NULL PRIMARY KEY);\n' +
  'INSERT INTO "offline_test_guard" ("x") SELECT 1 FROM "user";\n' +
  'INSERT INTO "offline_test_guard" ("x") SELECT 1 FROM "user";\n'

// 崩溃钩子: 业务版本和外壳里所有读写数据库的 Worker 脚本开头都带着崩溃钩子 (见 offline-test-hook.ts), 只用于真实崩溃测试
export type 业务变体 = '正常' | '迁移失败' | '崩溃钩子'

let 主密钥: 签名密钥对 | undefined
let 攻击者密钥: 签名密钥对 | undefined
let 构建缓存 = new Map<string, Promise<string>>()

export function 获得主密钥(): 签名密钥对 {
  主密钥 ??= 生成签名密钥对()
  return 主密钥
}

/** 另一把不在启动器信任列表里的密钥, 用来伪造签名 */
export function 获得攻击者密钥(): 签名密钥对 {
  攻击者密钥 ??= 生成签名密钥对()
  return 攻击者密钥
}

function 相对根目录(目录: string): string {
  return path.relative(网站项目根目录, 目录)
}

async function 运行Parcel(任务名: string, 参数: string[], 环境变量: Record<string, string>): Promise<void> {
  await 执行任务({ [任务名]: { 说明: `需求测试: ${任务名}`, 环境变量, 运行: 命令('parcel', ...参数) } }, 任务名, {
    环境文件: 纯前端生产环境文件,
  })
}

function 只构建一次(键: string, 任务: () => Promise<string>): Promise<string> {
  let 已有 = 构建缓存.get(键)
  if (已有 !== undefined) return 已有
  let 新任务 = 任务()
  构建缓存.set(键, 新任务)
  // 失败的构建不缓存, 下一条流程可以重试
  新任务.catch((): void => void 构建缓存.delete(键))
  return 新任务
}

function 注入环境(): Record<string, string> {
  return { OFFLINE_SIGNING_PUBLIC_KEYS: 获得主密钥().公钥, OFFLINE_INITIAL_DB_FILE: 计算初始数据库文件名() }
}

/** 外壳 (引导页, 恢复页, 升级页, 启动器). 公钥列表在构建时注入, 所以整个进程只有一份 */
export function 构建外壳(): Promise<string> {
  return 只构建一次('外壳', async (): Promise<string> => {
    let 目录 = path.join(测试构建根目录, 'shell')
    await fs.promises.rm(目录, { recursive: true, force: true })
    await 运行Parcel(
      'bundle:offline-test-shell',
      [
        'build',
        '--no-autoinstall',
        '--no-cache',
        '--no-source-maps',
        外壳源码入口,
        '--dist-dir',
        相对根目录(目录),
        '--public-url',
        测试公共路径,
      ],
      注入环境(),
    )
    固定启动器位置(目录, 测试公共路径)
    return 目录
  })
}

/** 业务应用. 每个版本都用自己的公共路径 <公共路径>v/<版本>/ 单独打包 (与正式构建一致) */
export function 构建业务(版本: 版本号, 变体: 业务变体 = '正常'): Promise<string> {
  return 只构建一次(`业务-${版本}-${变体}`, async (): Promise<string> => {
    let 目录 = path.join(测试构建根目录, `biz-${版本}-${变体}`)
    await fs.promises.rm(目录, { recursive: true, force: true })
    await 运行Parcel(
      `bundle:offline-test-biz-${版本}`,
      [
        ...Parcel基础参数,
        '--no-scope-hoist',
        '--dist-dir',
        相对根目录(目录),
        '--public-url',
        `${测试公共路径}${版本目录(版本)}`,
      ],
      // 与正式构建 (web-build.ts 的 构建业务应用) 保持一致: 业务打包只注入公钥列表 (离线管理器检查更新需要)
      { OFFLINE_SIGNING_PUBLIC_KEYS: 获得主密钥().公钥 },
    )
    if (变体 === '迁移失败') 注入失败迁移(目录)
    if (变体 === '崩溃钩子') await 注入崩溃钩子(目录, /^(pure-frontend-api-worker|local-sqlite-worker)\..+\.js$/u)
    return 目录
  })
}

/**
 * 在已构建好的业务产物里追加一条会失败的迁移 (只改这份构建输出, 不碰 prisma/migrations 和任何已提交的生成文件).
 * 迁移清单被 Parcel 打进 API Worker 的脚本里, 末尾追加一项即可. 随后组装站点时会重新计算哈希并签名
 */
function 注入失败迁移(业务目录: string): void {
  let 候选 = fs
    .readdirSync(业务目录)
    .filter((文件): boolean => /^pure-frontend-api-worker\..+\.js$/u.test(文件))
    .filter((文件): boolean => fs.readFileSync(path.join(业务目录, 文件), 'utf8').includes('浏览器迁移列表'))
  let 目标文件 = 候选.find((文件): boolean =>
    fs.readFileSync(path.join(业务目录, 文件), 'utf8').includes('名称:"00000000000000_init"'),
  )
  if (目标文件 === undefined || 候选.length === 0) throw new Error('找不到包含浏览器迁移清单的 Worker 脚本')
  let 路径 = path.join(业务目录, 目标文件)
  let 内容 = fs.readFileSync(路径, 'utf8')
  let 匹配 = 内容.match(/(校验和:"[0-9a-f]{64}")\}\]/gu)
  if (匹配 === null || 匹配.length !== 1) throw new Error('浏览器迁移清单的结尾格式与预期不符, 无法注入失败迁移')
  let 新迁移 = `{名称:${JSON.stringify(失败迁移名)},SQL:${JSON.stringify(失败迁移SQL)},校验和:"${'f'.repeat(64)}"}`
  fs.writeFileSync(
    路径,
    内容.replace(/(校验和:"[0-9a-f]{64}")\}\]/u, (_全部, 前: string): string => `${前}},${新迁移}]`),
    'utf8',
  )
}

/** 给目录里匹配的 Worker 脚本前置崩溃钩子. 只改这份构建输出; 随后组装站点时重新计算哈希并签名 */
async function 注入崩溃钩子(目录: string, 文件匹配: RegExp): Promise<void> {
  let 钩子脚本 = (await 崩溃钩子服务.获得()).钩子脚本()
  let 命中 = fs.readdirSync(目录).filter((文件): boolean => 文件匹配.test(文件))
  if (命中.length === 0) throw new Error(`没有找到要注入崩溃钩子的 Worker 脚本 (${目录})`)
  for (let 文件 of 命中) {
    let 路径 = path.join(目录, 文件)
    fs.writeFileSync(路径, 前置钩子脚本(fs.readFileSync(路径, 'utf8'), 钩子脚本), 'utf8')
  }
}

/** 带崩溃钩子的外壳: 复制已构建的外壳, 给外壳 SQLite Worker 前置钩子 */
function 构建钩子外壳(): Promise<string> {
  return 只构建一次('外壳-崩溃钩子', async (): Promise<string> => {
    let 源 = await 构建外壳()
    let 目录 = path.join(测试构建根目录, 'shell-hook')
    await fs.promises.rm(目录, { recursive: true, force: true })
    await fs.promises.cp(源, 目录, { recursive: true })
    await 注入崩溃钩子(目录, /^shell-sqlite-worker\..+\.js$/u)
    return 目录
  })
}

export type 站点选项 = { 版本: 版本号; 变体?: 业务变体 }

/** 把外壳和某个版本拼成一个完整站点目录并签名, 返回目录. 服务器上只放这一个版本 (与线上一致) */
export function 组装站点(选项: 站点选项): Promise<string> {
  let 变体 = 选项.变体 ?? '正常'
  return 只构建一次(`站点-${选项.版本}-${变体}`, (): Promise<string> => 实际组装站点(选项))
}

async function 实际组装站点(选项: 站点选项): Promise<string> {
  let 变体 = 选项.变体 ?? '正常'
  let [外壳目录, 业务目录] = await Promise.all([
    变体 === '崩溃钩子' ? 构建钩子外壳() : 构建外壳(),
    构建业务(选项.版本, 变体),
  ])
  let 站点目录 = path.join(测试构建根目录, `site-${选项.版本}-${变体}`)
  await 组装离线产物({
    业务目录,
    外壳目录,
    暂存目录: 站点目录,
    版本: 选项.版本,
    gitCommit: 'offline-requirement-test',
    配置: { 私钥: 获得主密钥().私钥, 公钥列表: [获得主密钥().公钥] },
    // 失败迁移只存在于这份构建输出里, 校验和是注入时写死的 (见 注入失败迁移)
    ...(变体 === '迁移失败' ? { 迁移列表: [...读取迁移列表(), { name: 失败迁移名, checksum: 'f'.repeat(64) }] } : {}),
  })
  验证离线产物(站点目录, [获得主密钥().公钥])
  return 站点目录
}

// 以下是在已签名站点上做手脚的辅助, 用来构造被篡改的发布物. 每种改动复制出一份新目录, 不影响原站点

async function 复制站点(源目录: string, 名称: string): Promise<string> {
  let 目标 = path.join(测试构建根目录, `site-${名称}`)
  await fs.promises.rm(目标, { recursive: true, force: true })
  await fs.promises.cp(源目录, 目标, { recursive: true })
  return 目标
}

/** 清单和版本列表被另一把密钥重新签名: 文件哈希都对得上, 但签名不是受信任的密钥签的 */
export async function 构造攻击者重签站点(源目录: string, 版本: 版本号, 名称: string): Promise<string> {
  let 目标 = await 复制站点(源目录, 名称)
  for (let [内容文件, 签名文件] of [
    [path.join(目标, 版本目录(版本), 'manifest.json'), path.join(目标, 版本目录(版本), 'manifest.sig')],
    [path.join(目标, 'versions.json'), path.join(目标, 'versions.sig')],
  ] as const) {
    fs.writeFileSync(签名文件, `${签名(获得攻击者密钥().私钥, fs.readFileSync(内容文件))}\n`, 'utf8')
  }
  return 目标
}

/** 清单和签名都没动, 但某个文件的内容被改了 (哈希与大小都对不上) */
export async function 构造文件被篡改站点(源目录: string, 版本: 版本号, 名称: string): Promise<string> {
  let 目标 = await 复制站点(源目录, 名称)
  let 版本目录路径 = path.join(目标, 版本目录(版本))
  let 脚本 = fs.readdirSync(版本目录路径).find((文件): boolean => /^login\..+\.js$/u.test(文件))
  if (脚本 === undefined) throw new Error('找不到可以篡改的业务脚本')
  fs.appendFileSync(path.join(版本目录路径, 脚本), '\n// tampered\n')
  return 目标
}

/** 用另一个公共路径构造某个版本的离线安装包: 入口页里引用的绝对路径不在当前站点作用域下, 并重新签名 */
export async function 构造其他公共路径的版本目录(源站点: string, 版本: 版本号, 名称: string): Promise<string> {
  let 目标站点 = await 复制站点(源站点, 名称)
  let 版本目录路径 = path.join(目标站点, 版本目录(版本))
  let 入口文件 = path.join(版本目录路径, 'index.html')
  fs.writeFileSync(
    入口文件,
    fs.readFileSync(入口文件, 'utf8').replaceAll(`${测试公共路径}v/`, '/other-test-path/v/'),
    'utf8',
  )
  let 清单文件 = path.join(版本目录路径, 'manifest.json')
  let 清单: 版本清单 = 版本清单模式.parse(JSON.parse(fs.readFileSync(清单文件, 'utf8')))
  let 新内容 = fs.readFileSync(入口文件)
  fs.writeFileSync(
    清单文件,
    `${JSON.stringify(
      {
        ...清单,
        files: 清单.files.map((文件) =>
          文件.path === 'index.html'
            ? { ...文件, size: 新内容.length, sha256: crypto.createHash('sha256').update(新内容).digest('hex') }
            : 文件,
        ),
      },
      null,
      2,
    )}\n`,
  )
  fs.writeFileSync(
    path.join(版本目录路径, 'manifest.sig'),
    `${签名(获得主密钥().私钥, fs.readFileSync(清单文件))}\n`,
    'utf8',
  )
  return 版本目录路径
}

/** 把站点里某个版本目录打成离线安装包字节 (与 pwa:package 的产物格式一致) */
export function 构造离线安装包(版本目录路径: string): Buffer {
  return 打包版本目录(版本目录路径, 项目标识, [获得主密钥().公钥]).字节
}

/** 用主密钥签发补丁文件文本 */
export function 签发测试补丁(载荷: 补丁载荷, 密钥: 签名密钥对 = 获得主密钥()): string {
  return 签发补丁文本(载荷, 密钥.私钥, [密钥.公钥])
}

/** 不开启离线版本的普通纯前端构建 (对应 web-build.ts 里 ENABLE_OFFLINE=false 的分支): 公共路径下直接就是业务页面, 没有启动器和版本目录 */
export function 构建未开启离线的站点(): Promise<string> {
  return 只构建一次('普通纯前端', async (): Promise<string> => {
    let 目录 = path.join(测试构建根目录, 'site-plain')
    await fs.promises.rm(目录, { recursive: true, force: true })
    await 运行Parcel(
      'bundle:offline-test-plain',
      [...Parcel基础参数, '--no-scope-hoist', '--dist-dir', 相对根目录(目录), '--public-url', 测试公共路径],
      {},
    )
    return 目录
  })
}

/** 模拟旧版本的清单: 去掉迁移列表 (旧启动器时代构建的版本没有它) 并用主密钥重新签名. 返回新站点目录 */
export async function 构造无迁移列表站点(源目录: string, 版本: 版本号, 名称: string): Promise<string> {
  let 目标 = await 复制站点(源目录, 名称)
  let 清单文件 = path.join(目标, 版本目录(版本), 'manifest.json')
  let { migrations: _去掉, ...其余 } = 版本清单模式.parse(JSON.parse(fs.readFileSync(清单文件, 'utf8')))
  fs.writeFileSync(清单文件, `${JSON.stringify(其余, null, 2)}\n`)
  fs.writeFileSync(
    path.join(目标, 版本目录(版本), 'manifest.sig'),
    `${签名(获得主密钥().私钥, fs.readFileSync(清单文件))}\n`,
    'utf8',
  )
  return 目标
}
