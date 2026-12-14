import { 项目标识 } from '../../../app/meta-info'
import { 版本目录 } from '../../../model/offline-version/offline-version'
import {
  构造独立归档字节,
  构造跳转首页HTML,
  独立元数据模式,
  独立元数据路径,
  独立平台列表,
  独立平台选项,
  独立归档条目,
  独立数据库路径,
  独立程序平台,
} from '../../../model/offline-version/standalone-archive'
import { 离线存储 } from '../offline-store'
import { 持有版本操作锁, 版本操作被占用提示 } from '../offline-version-op'
import { 外壳SQLite客户端 } from './shell-sqlite-client'

export { 独立平台列表 }
export type { 独立平台选项, 独立程序平台 }

export function 探测默认平台(): 独立程序平台 {
  let ua = navigator.userAgent.toLowerCase()
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos-arm64'
  if (ua.includes('linux')) return 'linux-x64'
  return 'win-x64'
}

function 查找平台选项(平台: 独立程序平台): 独立平台选项 {
  for (let 项 of 独立平台列表) {
    if (项.平台 === 平台) return 项
  }
  return { 平台: 'win-x64', 名称: 'Windows (x64)', 壳文件名: 'standalone-server-win-x64.exe', 输出扩展名: '.exe' }
}

function 推断内容类型(路径: string): string {
  let 小写 = 路径.toLowerCase()
  if (小写.endsWith('.html') || 小写.endsWith('.htm')) return 'text/html; charset=utf-8'
  if (小写.endsWith('.js') || 小写.endsWith('.mjs')) return 'text/javascript; charset=utf-8'
  if (小写.endsWith('.css')) return 'text/css; charset=utf-8'
  if (小写.endsWith('.json')) return 'application/json; charset=utf-8'
  if (小写.endsWith('.wasm')) return 'application/wasm'
  if (小写.endsWith('.sig') || 小写.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (小写.endsWith('.svg')) return 'image/svg+xml'
  if (小写.endsWith('.png')) return 'image/png'
  if (小写.endsWith('.ico')) return 'image/x-icon'
  return 'application/octet-stream'
}

async function 按需Gzip压缩(原始字节: Uint8Array<ArrayBuffer>): Promise<{ isGzip: boolean; bytes: Uint8Array }> {
  if (typeof CompressionStream === 'undefined' || 原始字节.byteLength < 128) {
    return { isGzip: false, bytes: 原始字节 }
  }
  try {
    let 流 = new Blob([原始字节]).stream().pipeThrough(new CompressionStream('gzip'))
    let 压缩缓冲 = await new Response(流).arrayBuffer()
    let 压缩字节 = new Uint8Array(压缩缓冲)
    if (压缩字节.byteLength < 原始字节.byteLength) {
      return { isGzip: true, bytes: 压缩字节 }
    }
  } catch {
    // 浏览器不支持或压缩异常时回退未压缩字节
  }
  return { isGzip: false, bytes: 原始字节 }
}

export type 独立导出结果 =
  | { 结果: '成功'; 文件名: string; 内容: Blob; 包含数据库: boolean; 文件数: number }
  | { 结果: '被占用'; 说明: string }
  | { 结果: '失败'; 说明: string }

export async function 导出独立运行程序(
  作用域: string,
  平台: 独立程序平台,
  包含当前数据库: boolean,
  选项?: { 目标版本?: string; 目标槽id?: string },
): Promise<独立导出结果> {
  let 平台信息 = 查找平台选项(平台)
  let 壳响应: Response
  try {
    壳响应 = await fetch(`${作用域}standalone-shells/${平台信息.壳文件名}`)
  } catch (错误: unknown) {
    let 说明 = 错误 instanceof Error ? 错误.message : String(错误)
    return { 结果: '失败', 说明: `拉取独立运行壳失败: ${说明}` }
  }
  if (壳响应.ok === false) {
    return {
      结果: '失败',
      说明: `服务器未提供 ${平台信息.名称} 独立运行壳 (${平台信息.壳文件名}, HTTP ${壳响应.status})`,
    }
  }
  let 空壳字节 = new Uint8Array(await 壳响应.arrayBuffer())

  let 存储 = new 离线存储(项目标识)
  let 数据库 = new 外壳SQLite客户端()
  try {
    let 锁结果 = await 持有版本操作锁(async (): Promise<独立导出结果> => {
      let 指针 = await 存储.读当前指针()
      let 目标版本 = 选项?.目标版本 ?? 指针?.version
      if (目标版本 === undefined) return { 结果: '失败', 说明: '当前没有已安装的版本' }
      let 登记 = await 存储.读版本登记(目标版本)
      if (登记 === undefined) return { 结果: '失败', 说明: `找不到版本 ${目标版本} 的缓存登记` }

      let 缓存 = await caches.open(登记.cacheName)
      let 请求列表 = await 缓存.keys()
      if (请求列表.length === 0) return { 结果: '失败', 说明: `版本 ${目标版本} 的缓存为空，无法导出` }

      let 条目列表: 独立归档条目[] = []
      let 已有路径 = new Set<string>()
      let 版本前缀 = decodeURIComponent(`${new URL(作用域).pathname}${版本目录(目标版本)}`)
      let 入口路径 = `${版本前缀}index.html`
      let 支持独立包数据导入 = false

      for (let 请求 of 请求列表) {
        let 缓存响应 = await 缓存.match(请求)
        if (缓存响应 === undefined) continue
        let 路径名 = decodeURIComponent(new URL(请求.url).pathname)
        if (已有路径.has(路径名) === true) continue
        已有路径.add(路径名)
        let 原始 = new Uint8Array(await 缓存响应.arrayBuffer())
        if (路径名.toLowerCase().endsWith('.js') === true && 支持独立包数据导入 === false) {
          let 文本 = new TextDecoder().decode(原始)
          if (文本.includes(独立元数据路径) === true) 支持独立包数据导入 = true
        }
        let 原始类型 = 缓存响应.headers.get('content-type')
        let 类型 = 原始类型 !== null && 原始类型.trim() !== '' ? 原始类型 : 推断内容类型(路径名)
        let 压缩结果 = await 按需Gzip压缩(原始)
        条目列表.push({ path: 路径名, contentType: 类型, isGzip: 压缩结果.isGzip, bytes: 压缩结果.bytes })
      }

      if (已有路径.has(入口路径) === false) {
        return { 结果: '失败', 说明: `当前版本缓存缺少入口文件 (${入口路径})，建议先修复当前版本` }
      }

      let 跳转字节 = new TextEncoder().encode(构造跳转首页HTML(encodeURI(入口路径)))
      if (已有路径.has('/index.html') === false) {
        条目列表.push({ path: '/index.html', contentType: 'text/html; charset=utf-8', isGzip: false, bytes: 跳转字节 })
      }
      if (版本前缀 !== '/' && 已有路径.has(`${版本前缀}index.html`) === true) {
        let 路径末尾 = 版本前缀.endsWith('/') ? `${版本前缀}` : `${版本前缀}/`
        if (已有路径.has(路径末尾) === false) {
          let 原始入口 = 条目列表.find((项): boolean => 项.path === 入口路径)
          if (原始入口 !== undefined) {
            条目列表.push({
              path: 路径末尾,
              contentType: 原始入口.contentType,
              isGzip: 原始入口.isGzip,
              bytes: 原始入口.bytes,
            })
          }
        }
      }

      let 实际包含数据库 = false
      let 目标槽id = 选项?.目标槽id ?? (指针 !== undefined && 指针.version === 目标版本 ? 指针.slotId : undefined)
      if (包含当前数据库 === true && 目标槽id !== undefined) {
        let 槽 = await 存储.读数据库槽(目标槽id)
        if (槽 !== undefined) {
          if (槽.version !== 目标版本) {
            return { 结果: '失败', 说明: `选中的数据存档版本 (${槽.version}) 与导出版本 (${目标版本}) 不一致` }
          }
          let 数据库字节 = await 数据库.导出(槽.fileName)
          if (数据库字节.byteLength > 0) {
            if (支持独立包数据导入 === false) {
              return {
                结果: '失败',
                说明: `版本 (${目标版本}) 不支持独立包数据库导入，请改用新版本或取消勾选“包含数据存档”`,
              }
            }
            let 摘要 = await 数据库.读取摘要(槽.fileName)
            if (摘要.完整性问题 !== undefined) {
              return { 结果: '失败', 说明: `数据存档完整性校验未通过 (${摘要.完整性问题})，无法打包进独立程序` }
            }
            let 压缩库 = await 按需Gzip压缩(数据库字节)
            条目列表.push({
              path: 独立数据库路径,
              contentType: 'application/octet-stream',
              isGzip: 压缩库.isGzip,
              bytes: 压缩库.bytes,
            })
            实际包含数据库 = true
          }
        }
      }

      // 每次导出写入唯一实例元数据, 确保独立包环境可识别且不同导出包使用独立数据库文件名
      let 元数据字节 = new TextEncoder().encode(
        JSON.stringify(
          独立元数据模式.parse({ schemaVersion: 1, instanceId: crypto.randomUUID(), hasDatabase: 实际包含数据库 }),
        ),
      )
      条目列表.push({
        path: 独立元数据路径,
        contentType: 'application/json; charset=utf-8',
        isGzip: false,
        bytes: 元数据字节,
      })

      let 归档字节 = 构造独立归档字节(空壳字节, 条目列表)
      let 文件名 = `${项目标识}-${目标版本}-${平台信息.平台}${平台信息.输出扩展名}`
      return {
        结果: '成功',
        文件名,
        内容: new Blob([归档字节], { type: 'application/octet-stream' }),
        包含数据库: 实际包含数据库,
        文件数: 条目列表.length,
      }
    })
    if (锁结果.被占用 === true) return { 结果: '被占用', 说明: 版本操作被占用提示 }
    return 锁结果.值
  } finally {
    数据库.关闭()
    存储.关闭()
  }
}
