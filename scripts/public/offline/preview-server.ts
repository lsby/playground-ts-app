import fs from 'fs'
import http from 'http'
import path from 'path'
import { z } from 'zod'
import { 报告网站发布错误, 网站发布错误, 获取平台配置, 读取网站配置, type 网站平台 } from '../web-config'

let 内容类型表: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.sig': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

function 解析参数(参数列表: string[]): { 平台: 网站平台; 端口: number } {
  let 参数 = 参数列表.filter((值): boolean => 值 !== '--')
  let 平台 = 'oss'
  let 端口 = '8787'
  for (let 序号 = 0; 序号 < 参数.length; 序号 += 1) {
    let 名称 = 参数[序号]
    let 值 = 参数[序号 + 1]
    if ((名称 !== '--platform' && 名称 !== '--port') || 值 === undefined)
      throw new 网站发布错误('仅支持 --platform <oss|github-pages> 和 --port <端口>')
    if (名称 === '--platform') 平台 = 值
    else 端口 = 值
    序号 += 1
  }
  return {
    平台: z.enum(['oss', 'github-pages']).parse(平台),
    端口: z.coerce.number().int().min(1024).max(65535).parse(端口),
  }
}

function 启动预览(): void {
  let { 平台, 端口 } = 解析参数(process.argv.slice(2))
  let 目标 = 获取平台配置(平台, 读取网站配置())
  if (fs.existsSync(path.join(目标.产物目录, 'index.html')) === false)
    throw new 网站发布错误(
      `找不到产物 ${目标.产物目录}, 请先运行 public:web:${平台 === 'oss' ? 'oss' : 'github-pages'} -- --build-only`,
    )
  let 根 = path.resolve(目标.产物目录)
  let 服务器 = http.createServer((请求, 响应): void => {
    let 路径名 = decodeURIComponent(new URL(请求.url ?? '/', 'http://127.0.0.1').pathname)
    if (路径名.startsWith(目标.公共路径) === false) {
      响应.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(`请访问 ${目标.公共路径}`)
      return
    }
    let 相对 = 路径名.slice(目标.公共路径.length)
    let 文件 = path.resolve(根, 相对 === '' || 相对.endsWith('/') ? `${相对}index.html` : 相对)
    if (
      文件.startsWith(`${根}${path.sep}`) === false ||
      fs.existsSync(文件) === false ||
      fs.statSync(文件).isFile() === false
    ) {
      响应.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
      return
    }
    // 与线上一致: 带哈希的文件长期缓存, 其余必须重新校验 (Service Worker 脚本尤其需要)
    let 带哈希 = /\.[a-f0-9]{8}\./u.test(path.basename(文件))
    响应.writeHead(200, {
      'content-type': 内容类型表[path.extname(文件)] ?? 'application/octet-stream',
      'cache-control': 带哈希 === true ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    fs.createReadStream(文件).pipe(响应)
  })
  服务器.listen(端口, '127.0.0.1', (): void => {
    console.log(`离线版本预览 (${平台}): http://localhost:${String(端口)}${目标.公共路径}`)
    console.log('按 Ctrl+C 停止')
  })
  let 停止 = (): void => {
    服务器.close()
    服务器.closeAllConnections()
  }
  process.on('SIGINT', 停止)
  process.on('SIGTERM', 停止)
}

try {
  启动预览()
} catch (错误: unknown) {
  报告网站发布错误(错误)
}
