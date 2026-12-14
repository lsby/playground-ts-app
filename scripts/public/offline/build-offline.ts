import crypto from 'crypto'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import {
  启动器协议版本,
  外壳清单文件名,
  外壳清单模式,
  清单文件名,
  清单签名文件名,
  版本列表文件名,
  版本列表模式,
  版本列表签名文件名,
  版本号模式,
  版本清单模式,
  版本目录,
  type 版本号,
  type 版本清单,
  type 迁移条目,
} from '../../../src/model/offline-version/offline-version'
import { 浏览器迁移列表 } from '../../../src/web/pure-frontend/local-schema'
import { 读取环境文件明文 } from '../../setup/env-crypto-core.mjs'
import { 纯前端生产环境文件 } from '../../task/model/task-common'
import { 发布信息文件名 } from '../release-info'
import { 网站发布错误, 网站项目根目录, type 网站配置 } from '../web-config'
import { 由私钥推导公钥, 签名, 解析公钥列表, 验签 } from './signing'

export let 外壳源码入口 = 'src/web/offline/shell/*.html'
export let 外壳构建目录 = path.join(网站项目根目录, 'dist/offline-shell')
export let 独立壳构建目录 = path.join(网站项目根目录, 'dist/standalone-shells')
export let 离线暂存目录 = path.join(网站项目根目录, 'dist/offline-stage')

// 这些文件属于发布元数据, 不算外壳的一部分
let 非外壳文件 = new Set([外壳清单文件名, 版本列表文件名, 版本列表签名文件名, 发布信息文件名, 'website-build.json'])

export type 离线配置 = { 私钥: string; 公钥列表: string[] }

export function 读取离线配置(配置: 网站配置): 离线配置 {
  if (配置.PWA_SIGNING_PRIVATE_KEY === '' || 配置.PWA_SIGNING_PUBLIC_KEYS === '')
    throw new 网站发布错误('启用离线版本时必须配置 PWA_SIGNING_PRIVATE_KEY 和 PWA_SIGNING_PUBLIC_KEYS')
  let 公钥列表 = 解析公钥列表(配置.PWA_SIGNING_PUBLIC_KEYS)
  // 私钥对应的公钥必须在列表中, 否则签出来的东西连自己都验不过
  let 对应公钥 = 由私钥推导公钥(配置.PWA_SIGNING_PRIVATE_KEY)
  if (公钥列表.includes(对应公钥) === false)
    throw new 网站发布错误('PWA_SIGNING_PUBLIC_KEYS 中不包含签名私钥对应的公钥')
  return { 私钥: 配置.PWA_SIGNING_PRIVATE_KEY, 公钥列表 }
}

export function 读取包版本号(): 版本号 {
  let 包 = z
    .object({ version: 版本号模式 })
    .passthrough()
    .parse(JSON.parse(fs.readFileSync(path.join(网站项目根目录, 'package.json'), 'utf8')))
  return 包.version
}

// 与 src/web/mock/db-dialect-mock.ts 的 创建sqlite数据库适配器 规则一致
export function 计算初始数据库文件名(): string {
  let 环境 = z
    .object({ DB_PATH: z.string().min(1) })
    .passthrough()
    .parse(dotenv.parse(读取环境文件明文(网站项目根目录, 纯前端生产环境文件)))
  let 文件名 = 环境.DB_PATH.split(/[/\\]/u).pop()
  if (文件名 === undefined || 文件名 === '') throw new 网站发布错误('无法从 DB_PATH 获得数据库文件名')
  let 完整文件名 = `${项目标识}-${文件名}`
  // SQLite 的 IndexedDB VFS 限制文件路径最长 64 字节 (mxPathname), 超出时数据库无法打开
  if (Buffer.byteLength(完整文件名, 'utf8') > 60)
    throw new 网站发布错误(
      `数据库文件名过长 (${完整文件名}), 请缩短项目标识或 DB_PATH 的文件名, SQLite 路径上限 64 字节`,
    )
  return 完整文件名
}

/**
 * 读取 prisma/migrations 的完整迁移列表 (按迁移链顺序). 与 scripts/gen/gen-local-schema.ts 的计算方式完全一致:
 * 目录按 localeCompare 排序, migration.sql 的 \r\n 先换成 \n 再取 sha256. 并与浏览器端生成的 local-schema.ts 逐项核对,
 * 不一致说明生成文件过期 (需要先运行 generate:all), 直接中止, 免得版本清单里的迁移列表与浏览器真正执行的迁移不同
 */
export function 读取迁移列表(): 迁移条目[] {
  let 迁移目录 = path.join(网站项目根目录, 'prisma/migrations')
  let 列表 = fs
    .readdirSync(迁移目录, { withFileTypes: true })
    .filter((项): boolean => 项.isDirectory() === true)
    .sort((左, 右) => 左.name.localeCompare(右.name))
    .map((项): 迁移条目 => {
      let SQL路径 = path.join(迁移目录, 项.name, 'migration.sql')
      if (fs.existsSync(SQL路径) === false) throw new 网站发布错误(`迁移缺少 migration.sql: ${项.name}`)
      let SQL = fs.readFileSync(SQL路径, 'utf-8').replace(/\r\n/gu, '\n')
      return { name: 项.name, checksum: crypto.createHash('sha256').update(SQL).digest('hex') }
    })
  if (列表.length === 0) throw new 网站发布错误('prisma/migrations 下没有迁移目录')
  let 浏览器侧 = JSON.stringify(浏览器迁移列表.map((迁移) => ({ name: 迁移.名称, checksum: 迁移.校验和 })))
  if (JSON.stringify(列表) !== 浏览器侧)
    throw new 网站发布错误('prisma/migrations 与 src/web/pure-frontend/local-schema.ts 不一致, 请先运行 generate:all')
  return 列表
}

function 列出相对文件(根目录: string, 子目录 = ''): string[] {
  let 结果: string[] = []
  for (let 项 of fs.readdirSync(path.join(根目录, 子目录), { withFileTypes: true })) {
    let 相对 = 子目录 === '' ? 项.name : `${子目录}/${项.name}`
    if (项.isSymbolicLink() === true || 项.name.startsWith('.') === true)
      throw new 网站发布错误('网站产物禁止包含符号链接或隐藏文件')
    if (项.isDirectory() === true) 结果.push(...列出相对文件(根目录, 相对))
    else if (项.isFile() === true) 结果.push(相对)
    else throw new 网站发布错误('网站产物包含非普通文件')
  }
  return 结果.sort()
}

function 计算sha256(内容: Buffer): string {
  return crypto.createHash('sha256').update(内容).digest('hex')
}

function 写入JSON(文件: string, 值: unknown): Buffer {
  let 内容 = Buffer.from(`${JSON.stringify(值, null, 2)}\n`, 'utf8')
  fs.writeFileSync(文件, 内容)
  return 内容
}

function 签名并验签(配置: 离线配置, 内容文件: string, 签名文件: string): void {
  let 内容 = fs.readFileSync(内容文件)
  fs.writeFileSync(签名文件, `${签名(配置.私钥, 内容)}\n`, 'utf8')
  if (验签(配置.公钥列表, fs.readFileSync(内容文件), fs.readFileSync(签名文件, 'utf8')) === false)
    throw new 网站发布错误(`签名后验签失败: ${path.basename(内容文件)}`)
}

// Parcel 对 "源文件在入口目录之外" 的 Service Worker 会输出到 up_/ 之类的子目录 (文件名不带哈希, 但路径不在根).
// 启动器必须位于根目录才能控制整个站点, 因此统一搬到根目录的 sw.js, 并改写 Parcel 写在页面里的地址
export function 固定启动器位置(外壳目录: string, 公共路径: string): void {
  let 文件 = 列出相对文件(外壳目录)
  if (文件.includes('sw.js') === true) return
  let 候选 = 文件.filter((相对): boolean => path.posix.basename(相对) === 'sw.js')
  let 原路径 = 候选[0]
  if (候选.length !== 1 || 原路径 === undefined) throw new 网站发布错误('外壳产物中必须有且只有一个 sw.js (启动器)')
  let 旧地址 = `${公共路径}${原路径}`
  let 引用数 = 0
  for (let 相对 of 文件) {
    if (相对 === 原路径 || /\.(?:html|js)$/u.test(相对) === false) continue
    let 内容 = fs.readFileSync(path.join(外壳目录, 相对), 'utf8')
    if (内容.includes(旧地址) === false) continue
    引用数 += 1
    fs.writeFileSync(path.join(外壳目录, 相对), 内容.replaceAll(旧地址, `${公共路径}sw.js`), 'utf8')
  }
  if (引用数 === 0) throw new 网站发布错误(`没有找到对启动器 ${原路径} 的引用, 无法固定其位置`)
  fs.renameSync(path.join(外壳目录, 原路径), path.join(外壳目录, 'sw.js'))
  let 目录 = path.dirname(path.join(外壳目录, 原路径))
  while (目录 !== path.resolve(外壳目录) && fs.readdirSync(目录).length === 0) {
    fs.rmdirSync(目录)
    目录 = path.dirname(目录)
  }
}

// 浏览器只在 sw.js 字节变化时安装新启动器并重新缓存外壳. 外壳页面改了而 sw.js 没变时用户拿不到新外壳,
// 因此把全部外壳文件的指纹追加到 sw.js 末尾的注释里, 外壳任何变化都会让 sw.js 变化
function 写入外壳指纹(暂存目录: string, 外壳文件: string[]): void {
  let 启动器路径 = path.join(暂存目录, 'sw.js')
  if (外壳文件.includes('sw.js') === false || fs.existsSync(启动器路径) === false)
    throw new 网站发布错误('外壳产物缺少根目录 sw.js')
  let 摘要 = crypto.createHash('sha256')
  for (let 相对 of [...外壳文件].sort()) {
    摘要.update(相对)
    摘要.update(fs.readFileSync(path.join(暂存目录, 相对)))
  }
  // 追加为全局常量, 启动器用它区分各自的外壳缓存 (launcher-context.ts 的 当前外壳缓存名)
  fs.appendFileSync(启动器路径, `\nglobalThis['离线外壳指纹'] = '${摘要.digest('hex')}';\n`)
}

// 把业务产物和外壳产物拼成最终目录结构, 并生成清单与签名. 暂存目录 = 最终产物目录的内容
export async function 组装离线产物(参数: {
  业务目录: string
  外壳目录: string
  暂存目录: string
  版本: 版本号
  gitCommit: string
  配置: 离线配置
  // 默认读取 prisma/migrations 的完整迁移列表; 需求测试构建带额外迁移的版本时由调用方显式传入完整列表
  迁移列表?: 迁移条目[]
  // 网站正式构建时要求独立运行壳必须齐全; 单元测试仅验证离线版本流程时可跳过
  要求独立壳?: boolean
  独立壳文件列表?: string[]
}): Promise<void> {
  let { 业务目录, 外壳目录, 暂存目录, 版本, gitCommit, 配置 } = 参数
  if (fs.existsSync(path.join(外壳目录, 'index.html')) === false) throw new 网站发布错误('外壳产物缺少 index.html')
  await fs.promises.rm(暂存目录, { recursive: true, force: true })
  fs.mkdirSync(暂存目录, { recursive: true })
  // Node 24 的同步递归复制在 Windows 中文路径下可能直接终止进程, 使用异步文件操作保留正常的错误处理.
  await fs.promises.cp(外壳目录, 暂存目录, { recursive: true })
  if (参数.要求独立壳 === true) {
    if (fs.existsSync(独立壳构建目录) === false) {
      throw new 网站发布错误(`缺少独立运行壳目录: ${独立壳构建目录}，请先运行 npm run task -- build:standalone-shells`)
    }
    let 期望文件列表 = 参数.独立壳文件列表 ?? []
    let 独立壳目标目录 = path.join(暂存目录, 'standalone-shells')
    fs.mkdirSync(独立壳目标目录, { recursive: true })
    for (let 文件名 of 期望文件列表) {
      let 源路径 = path.join(独立壳构建目录, 文件名)
      if (fs.existsSync(源路径) === false || fs.statSync(源路径).size === 0) {
        throw new 网站发布错误(`缺少独立运行壳文件: ${源路径}，请先运行 npm run task -- build:standalone-shells`)
      }
      await fs.promises.cp(源路径, path.join(独立壳目标目录, 文件名))
    }
  } else if (fs.existsSync(独立壳构建目录) === true) {
    let 独立壳目标目录 = path.join(暂存目录, 'standalone-shells')
    let 期望文件列表 = 参数.独立壳文件列表 ?? []
    for (let 文件名 of 期望文件列表) {
      let 源路径 = path.join(独立壳构建目录, 文件名)
      if (fs.existsSync(源路径) === true && fs.statSync(源路径).size > 0) {
        fs.mkdirSync(独立壳目标目录, { recursive: true })
        await fs.promises.cp(源路径, path.join(独立壳目标目录, 文件名))
      }
    }
  }
  let 版本目录路径 = path.join(暂存目录, 版本目录(版本))
  if (fs.existsSync(版本目录路径) === true) throw new 网站发布错误('外壳产物与版本目录冲突')
  fs.mkdirSync(版本目录路径, { recursive: true })
  await fs.promises.cp(业务目录, 版本目录路径, { recursive: true })

  // 外壳清单: 根目录下除 v/, standalone-shells/ 与发布元数据外的全部文件
  let 外壳文件 = 列出相对文件(暂存目录).filter(
    (相对): boolean =>
      相对.startsWith('v/') === false &&
      相对.startsWith('standalone-shells/') === false &&
      非外壳文件.has(相对) === false,
  )
  写入JSON(path.join(暂存目录, 外壳清单文件名), 外壳清单模式.parse({ schemaVersion: 1, files: 外壳文件 }))
  写入外壳指纹(暂存目录, 外壳文件)

  // 版本清单
  let 版本文件 = 列出相对文件(版本目录路径).filter((相对): boolean => 相对 !== 清单文件名 && 相对 !== 清单签名文件名)
  if (版本文件.includes('index.html') === false) throw new 网站发布错误('业务产物缺少 index.html')
  let 迁移列表 = 参数.迁移列表 ?? 读取迁移列表()
  let 清单: 版本清单 = 版本清单模式.parse({
    schemaVersion: 1,
    version: 版本,
    minLauncherProtocol: 启动器协议版本,
    latestMigration: 迁移列表.at(-1)?.name,
    migrations: 迁移列表,
    gitCommit,
    entry: 'index.html',
    files: 版本文件.map((相对): { path: string; sha256: string; size: number } => {
      let 内容 = fs.readFileSync(path.join(版本目录路径, 相对))
      return { path: 相对, sha256: 计算sha256(内容), size: 内容.length }
    }),
  })
  写入JSON(path.join(版本目录路径, 清单文件名), 清单)
  签名并验签(配置, path.join(版本目录路径, 清单文件名), path.join(版本目录路径, 清单签名文件名))

  // 版本列表
  写入JSON(path.join(暂存目录, 版本列表文件名), 版本列表模式.parse({ schemaVersion: 1, latest: 版本 }))
  签名并验签(配置, path.join(暂存目录, 版本列表文件名), path.join(暂存目录, 版本列表签名文件名))
}

// 发布元数据 (release-info.json 等) 写入后, 外壳清单不应包含它们; 这里再整体检查产物
export function 检查产物不含私钥(产物目录: string, 私钥: string): void {
  let 私钥字节 = Buffer.from(私钥, 'utf8')
  for (let 相对 of 列出相对文件(产物目录)) {
    if (fs.readFileSync(path.join(产物目录, 相对)).includes(私钥字节) === true)
      throw new 网站发布错误(`产物文件包含签名私钥, 已中止: ${相对}`)
  }
}

// 对完整产物做一遍与浏览器端一致的校验: 签名, 版本列表, 清单, 逐文件哈希, 外壳文件齐全
export function 验证离线产物(产物目录: string, 公钥列表: string[]): void {
  let 读取已签名JSON = (相对: string, 签名相对: string): unknown => {
    let 内容 = fs.readFileSync(path.join(产物目录, 相对))
    if (验签(公钥列表, 内容, fs.readFileSync(path.join(产物目录, 签名相对), 'utf8')) === false)
      throw new 网站发布错误(`验签失败: ${相对}`)
    return JSON.parse(内容.toString('utf8'))
  }
  let 版本列表 = 版本列表模式.parse(读取已签名JSON(版本列表文件名, 版本列表签名文件名))
  let 版本目录路径 = path.join(产物目录, 版本目录(版本列表.latest))
  let 清单 = 版本清单模式.parse(JSON.parse(fs.readFileSync(path.join(版本目录路径, 清单文件名), 'utf8')) as unknown)
  let 清单内容 = fs.readFileSync(path.join(版本目录路径, 清单文件名))
  if (验签(公钥列表, 清单内容, fs.readFileSync(path.join(版本目录路径, 清单签名文件名), 'utf8')) === false)
    throw new 网站发布错误('验签失败: 版本清单')
  if (清单.version !== 版本列表.latest) throw new 网站发布错误('版本列表与版本清单的版本号不一致')
  let 实际文件 = 列出相对文件(版本目录路径).filter((相对): boolean => 相对 !== 清单文件名 && 相对 !== 清单签名文件名)
  if (JSON.stringify(实际文件) !== JSON.stringify(清单.files.map((文件): string => 文件.path).sort()))
    throw new 网站发布错误('版本目录的文件与清单不一致')
  for (let 文件 of 清单.files) {
    let 内容 = fs.readFileSync(path.join(版本目录路径, 文件.path))
    if (内容.length !== 文件.size || 计算sha256(内容) !== 文件.sha256)
      throw new 网站发布错误(`文件与清单不符: ${文件.path}`)
  }
  let 外壳清单 = 外壳清单模式.parse(JSON.parse(fs.readFileSync(path.join(产物目录, 外壳清单文件名), 'utf8')))
  for (let 相对 of 外壳清单.files) {
    if (fs.existsSync(path.join(产物目录, 相对)) === false) throw new 网站发布错误(`外壳清单中的文件不存在: ${相对}`)
  }
}
