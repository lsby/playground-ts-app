import { 项目标识 } from '../../../app/meta-info'
import {
  字节转文本,
  安装包头,
  安装包解析结果,
  检查安装包与清单一致,
  解析安装包,
  读取安装包文件,
} from '../../../model/offline-version/offline-maintenance'
import {
  启动器协议版本,
  检查可升级,
  清单总大小,
  清单文件名,
  清单签名文件名,
  版本号,
  版本清单,
  版本清单模式,
  版本登记,
  版本缓存名,
} from '../../../model/offline-version/offline-version'
import { 核对版本缓存, 版本缓存地址 } from '../offline-cache-check'
import { 读取签名公钥列表 } from '../offline-config'
import { 计算sha256, 验证签名 } from '../offline-crypto'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 升级频道名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'
import { 广播操作取消, 持有版本操作锁, 版本操作被占用提示, 独占运行锁并执行 } from '../offline-version-op'
import { 检查剩余空间 } from './backup-flow'

// 离线安装包安装 (恢复页): 走与在线安装相同的校验 (签名, 清单, 逐文件大小与 sha256), 另加平台检查.
// 全部校验通过后才写入. 新版本直接写入版本缓存再登记; 已登记的版本视为修复: 先写临时缓存, 再覆盖, 最后在一个事务里更新登记, 临时缓存最后删除

export let 安装包操作名 = '安装离线安装包'
// 临时缓存不用版本缓存的命名, 启动器清理残留缓存时不会误碰, 也不会被当成版本
export let 临时缓存前缀 = `${项目标识}-pkgtmp-`

let 内容类型表: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
}

function 推断内容类型(路径: string): string {
  let 扩展名 = /\.[^./]+$/u.exec(路径)?.[0].toLowerCase()
  return (扩展名 === undefined ? undefined : 内容类型表[扩展名]) ?? 'application/octet-stream'
}

function 取说明(错误: unknown): string {
  return 错误 instanceof Error ? 错误.message : String(错误)
}

function 复制为ArrayBuffer(字节: Uint8Array): ArrayBuffer {
  return new Uint8Array(字节).buffer
}

export type 安装包预检结果 = {
  版本: 版本号
  清单: 版本清单
  头: 安装包头
  解析: 安装包解析结果
  字节: Uint8Array
  // 该版本已登记: 安装视为修复, 会替换缓存
  是修复: boolean
  当前版本: 版本号 | undefined
  // 版本高于当前版本且不低于已登记的最高版本时, 可以直接走升级页升级
  可直接升级: boolean
  文件数: number
  总大小: number
}

/**
 * 平台检查: 入口 html 里引用的资源路径 (src, href) 必须以当前站点作用域下的 v/<版本>/ 开头.
 * 版本包在构建时按公共路径写入了绝对路径, 公共路径不同的平台 (例如 OSS 与 GitHub Pages) 的包不能互用.
 * 只用相对路径引用的入口无从判断, 视为通过 (相对路径在任何作用域下都能解析到版本目录)
 */
/** 收集入口 html 里引用资源的地址: 标签的 src, href 属性 (引号可有可无, 压缩后的 html 常常没有), 以及 importmap 里的地址 */
function 收集入口引用(入口html: string): string[] {
  let 引用列表: string[] = []
  for (let 标签 of 入口html.matchAll(/<[a-z][^>]*>/giu)) {
    for (let 属性 of 标签[0].matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/giu)) {
      let 值 = 属性[1] ?? 属性[2] ?? 属性[3]
      if (值 !== undefined) 引用列表.push(值)
    }
  }
  for (let 导入表 of 入口html.matchAll(/<script[^>]*type=["']?importmap["']?[^>]*>([\s\S]*?)<\/script>/giu)) {
    for (let 字符串 of (导入表[1] ?? '').matchAll(/"((?:\/|https?:\/\/)[^"]*)"/gu)) {
      if (字符串[1] !== undefined) 引用列表.push(字符串[1])
    }
  }
  return 引用列表
}

/**
 * 平台检查: 入口 html 里引用的资源路径 (src, href, importmap) 必须以当前站点作用域下的 v/<版本>/ 开头.
 * 版本包在构建时按公共路径写入了绝对路径, 公共路径不同的平台 (例如 OSS 与 GitHub Pages) 的包不能互用.
 * 只用相对路径引用的入口无从判断, 视为通过 (相对路径在任何作用域下都能解析到版本目录)
 */
export function 检查平台匹配(入口html: string, 作用域: string, 版本: 版本号): string | undefined {
  let 作用域地址 = new URL(作用域)
  let 期望路径前缀 = `${作用域地址.pathname}v/${版本}/`
  let 期望完整前缀 = `${作用域地址.origin}${期望路径前缀}`
  for (let 引用 of 收集入口引用(入口html)) {
    if (引用.startsWith('#') === true || /^(?:data|mailto|javascript|blob):/iu.test(引用) === true) continue
    let 是否匹配: boolean
    if (/^[a-z][a-z0-9+.-]*:/iu.test(引用) === true) 是否匹配 = 引用.startsWith(期望完整前缀)
    else if (引用.startsWith('//') === true) 是否匹配 = `${作用域地址.protocol}${引用}`.startsWith(期望完整前缀)
    else if (引用.startsWith('/') === true) 是否匹配 = 引用.startsWith(期望路径前缀)
    else continue
    if (是否匹配 === false)
      return `安装包与当前站点不匹配: 入口页面引用了 ${引用}, 而当前站点要求资源位于 ${期望路径前缀} 下 (安装包可能是为另一个公共路径或平台构建的)`
  }
  return undefined
}

/** 预检: 不写入任何东西, 不拿任何锁. 任何一项不符都抛出带原因的错误 */
export async function 预检安装包(内容: ArrayBuffer, 作用域: string, 存储: 离线存储): Promise<安装包预检结果> {
  let 字节 = new Uint8Array(内容)
  let 解析: 安装包解析结果
  try {
    解析 = 解析安装包(字节)
  } catch (错误) {
    throw new Error(`不是有效的离线安装包: ${取说明(错误)}`)
  }
  let 头 = 解析.头
  if (头.project !== 项目标识) throw new Error(`安装包属于项目 ${头.project}, 不能安装到 ${项目标识}`)

  let 清单字节 = 读取安装包文件(字节, 解析, 清单文件名)
  let 签名文本 = 字节转文本(读取安装包文件(字节, 解析, 清单签名文件名))
  if ((await 验证签名(读取签名公钥列表(), 复制为ArrayBuffer(清单字节), 签名文本)) === false)
    throw new Error('安装包中的版本清单签名验证失败, 拒绝安装')
  let 清单: 版本清单
  try {
    清单 = 版本清单模式.parse(JSON.parse(字节转文本(清单字节)))
  } catch (错误) {
    throw new Error(`版本清单格式不正确: ${取说明(错误)}`)
  }
  let 不一致 = 检查安装包与清单一致(头, 清单)
  if (不一致 !== undefined) throw new Error(不一致)
  if (清单.minLauncherProtocol > 启动器协议版本)
    throw new Error(`该版本需要启动器协议 ${清单.minLauncherProtocol}, 当前为 ${启动器协议版本}, 请先更新启动器`)

  for (let 文件 of 清单.files) {
    let 内容字节 = 读取安装包文件(字节, 解析, 文件.path)
    if (内容字节.byteLength !== 文件.size)
      throw new Error(`文件大小不符: ${文件.path} (清单 ${文件.size}, 实际 ${内容字节.byteLength})`)
    if ((await 计算sha256(复制为ArrayBuffer(内容字节))) !== 文件.sha256) throw new Error(`文件校验失败: ${文件.path}`)
  }

  let 入口字节 = 清单.files.some((文件) => 文件.path === 清单.entry)
    ? 读取安装包文件(字节, 解析, 清单.entry)
    : undefined
  if (入口字节 === undefined) throw new Error(`清单的入口文件 ${清单.entry} 不在文件列表中`)
  let 平台问题 = 检查平台匹配(字节转文本(入口字节), 作用域, 清单.version)
  if (平台问题 !== undefined) throw new Error(平台问题)

  let [指针, 登记列表] = await Promise.all([存储.读当前指针(), 存储.读全部版本登记()])
  let 已登记版本 = 登记列表.map((登记) => 登记.version)
  let 是修复 = 已登记版本.includes(清单.version)
  let 合并后版本 = 是修复 ? 已登记版本 : [...已登记版本, 清单.version]
  return {
    版本: 清单.version,
    清单,
    头,
    解析,
    字节,
    是修复,
    当前版本: 指针?.version,
    可直接升级:
      指针 !== undefined &&
      检查可升级(
        清单.version,
        指针.version,
        合并后版本.filter((版本) => 版本 !== 清单.version),
      ) === undefined,
    文件数: 清单.files.length,
    总大小: 清单总大小(清单),
  }
}

async function 写入缓存(
  预检: 安装包预检结果,
  缓存名: string,
  作用域: string,
  报告: (文字: string) => void,
): Promise<void> {
  await caches.delete(缓存名)
  let 缓存 = await caches.open(缓存名)
  let 序号 = 0
  for (let 文件 of 预检.清单.files) {
    序号 += 1
    if (序号 % 20 === 0 || 序号 === 预检.清单.files.length) 报告(`正在写入缓存 (${序号}/${预检.清单.files.length})...`)
    let 内容 = 复制为ArrayBuffer(读取安装包文件(预检.字节, 预检.解析, 文件.path))
    await 缓存.put(
      版本缓存地址(作用域, 预检.版本, 文件.path),
      new Response(内容, { status: 200, headers: { 'content-type': 推断内容类型(文件.path) } }),
    )
  }
}

/** 修复: 把临时缓存里的全部文件覆盖到版本缓存. 文件都已校验并完整写入临时缓存, 覆盖不会因为空间或内容问题半途失败 */
async function 覆盖版本缓存(临时缓存名: string, 目标缓存名: string): Promise<void> {
  let 临时 = await caches.open(临时缓存名)
  let 目标 = await caches.open(目标缓存名)
  for (let 请求 of await 临时.keys()) {
    let 响应 = await 临时.match(请求)
    if (响应 === undefined) throw new Error(`临时缓存缺少文件: ${请求.url}`)
    await 目标.put(请求, 响应)
  }
}

export type 安装包安装结果 =
  | { 结果: '成功'; 说明: string }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '失败'; 说明: string }

/** 清理上次中断留下的临时缓存. 调用方应持有版本操作锁 */
async function 清理临时缓存(): Promise<void> {
  for (let 名称 of await caches.keys()) if (名称.startsWith(临时缓存前缀) === true) await caches.delete(名称)
}

export async function 安装安装包(
  预检: 安装包预检结果,
  作用域: string,
  报告: (文字: string) => void,
): Promise<安装包安装结果> {
  let 存储 = new 离线存储(项目标识)
  let 频道 = new BroadcastChannel(升级频道名)
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<安装包安装结果> => {
      let 摘要 = `版本 ${预检.版本} (${预检.文件数} 个文件)`
      let 操作id = crypto.randomUUID()
      let 需要独占 = false
      try {
        await 清理临时缓存()
        let 空间问题 = await 检查剩余空间(预检.总大小 * 2)
        if (空间问题 !== undefined) throw new Error(空间问题)
        let 已登记 = await 存储.读版本登记(预检.版本)
        let 指针 = await 存储.读当前指针()
        // 修复正在使用的版本时, 其他页面可能正在读这份缓存, 先让它们退出
        需要独占 = 已登记 !== undefined && 指针?.version === 预检.版本
        let 缓存名 = 版本缓存名(项目标识, 预检.版本)
        let 写入任务 = async (): Promise<string> => {
          let 新登记: 版本登记 = {
            version: 预检.版本,
            installedAt: 已登记?.installedAt ?? Date.now(),
            manifest: 预检.清单,
            verified: true,
          }
          if (已登记 === undefined) {
            try {
              await 写入缓存(预检, 缓存名, 作用域, 报告)
              报告('正在写入登记记录...')
              await 存储.提交事务([{ 仓库: 'versions', 类型: '写入', 值: 新登记 }])
            } catch (错误) {
              await caches.delete(缓存名)
              throw 错误
            }
            return `已安装版本 ${预检.版本}`
          }
          let 临时缓存名 = `${临时缓存前缀}${crypto.randomUUID()}`
          try {
            await 写入缓存(预检, 临时缓存名, 作用域, 报告)
            报告('正在替换版本缓存...')
            await 覆盖版本缓存(临时缓存名, 缓存名)
            await 存储.提交事务([{ 仓库: 'versions', 类型: '写入', 值: 新登记 }])
          } finally {
            await caches.delete(临时缓存名)
          }
          let 核对 = await 核对版本缓存(作用域, 新登记)
          if (核对.结果 !== '一致') throw new Error(`替换后的缓存核对未通过: ${核对.问题.join('; ')}`)
          return `已修复版本 ${预检.版本}, 缓存已替换并核对一致`
        }
        let 说明 = 需要独占 ? await 独占运行锁并执行(频道, 操作id, 写入任务) : await 写入任务()
        if (需要独占 === true) 广播操作取消(频道, 操作id, undefined, '安装包修复已完成')
        await 记录维护操作(存储, 安装包操作名, `${摘要}: ${说明}`, true)
        return { 结果: '成功', 说明 }
      } catch (错误) {
        if (需要独占 === true) 广播操作取消(频道, 操作id, undefined, 取说明(错误))
        await 记录维护操作(存储, 安装包操作名, `${摘要}: ${取说明(错误)}`, false)
        return { 结果: '失败', 说明: 取说明(错误) }
      }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    频道.close()
    存储.关闭()
  }
}
