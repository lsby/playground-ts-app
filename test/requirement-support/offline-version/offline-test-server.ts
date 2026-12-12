import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { 测试公共路径 } from './offline-test-build'

// 进程内的静态站点服务, 逻辑与 scripts/public/offline/preview-server.ts 一致 (带哈希的文件长期缓存, 其余必须重新校验),
// 但可以在流程里随时切换站点目录 (模拟发布新版本), 停止和重新启动 (模拟断网). 端口用系统分配的空闲端口, 重启沿用同一个端口

let 内容类型表: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.sig': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

// 没能在流程里正常关闭 (例如流程失败) 的服务, 会在下一条流程开始时, 或进程退出时被关掉
let 存活服务们 = new Set<静态站点服务>()
process.once('exit', (): void => {
  for (let 服务 of 存活服务们) 服务.强制关闭()
})

export class 静态站点服务 {
  public static async 启动(站点目录: string): Promise<静态站点服务> {
    for (let 旧服务 of [...存活服务们]) await 旧服务.关闭()
    let 服务 = new 静态站点服务(站点目录)
    服务.端口值 = await 服务.监听(0)
    存活服务们.add(服务)
    return 服务
  }

  private 服务器: http.Server | undefined
  private 站点目录: string
  private 端口值 = 0
  // 请求日志: 方便断言 "断网时没有再访问服务器" 等
  public readonly 请求路径们: string[] = []

  private constructor(站点目录: string) {
    this.站点目录 = path.resolve(站点目录)
  }

  private 创建服务器(): http.Server {
    let 服务器 = http.createServer((请求, 响应): void => {
      let 路径名 = decodeURIComponent(new URL(请求.url ?? '/', 'http://127.0.0.1').pathname)
      this.请求路径们.push(路径名)
      if (路径名.startsWith(测试公共路径) === false) {
        响应.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(`请访问 ${测试公共路径}`)
        return
      }
      let 相对 = 路径名.slice(测试公共路径.length)
      let 文件 = path.resolve(this.站点目录, 相对 === '' || 相对.endsWith('/') ? `${相对}index.html` : 相对)
      if (
        文件.startsWith(`${this.站点目录}${path.sep}`) === false ||
        fs.existsSync(文件) === false ||
        fs.statSync(文件).isFile() === false
      ) {
        响应.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
        return
      }
      let 带哈希 = /\.[a-f0-9]{8}\./u.test(path.basename(文件))
      响应.writeHead(200, {
        'content-type': 内容类型表[path.extname(文件)] ?? 'application/octet-stream',
        'cache-control': 带哈希 === true ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      fs.createReadStream(文件).pipe(响应)
    })
    // 服务只是测试的辅助, 不能因为它没关而让进程挂着不退出
    服务器.unref()
    return 服务器
  }

  private async 监听(端口: number): Promise<number> {
    let 服务器 = this.创建服务器()
    this.服务器 = 服务器
    await new Promise<void>((完成, 失败): void => {
      服务器.once('error', 失败)
      服务器.listen(端口, '127.0.0.1', (): void => {
        服务器.off('error', 失败)
        完成()
      })
    })
    let 地址 = 服务器.address()
    if (地址 === null || typeof 地址 === 'string') throw new Error('静态站点服务没有得到端口')
    return 地址.port
  }

  /** 站点根地址, 以 / 结尾 */
  public 根地址(): string {
    return `http://127.0.0.1:${String(this.端口值)}${测试公共路径}`
  }

  /** 站点的源 (协议 + 主机 + 端口), 没有路径 */
  public 源(): string {
    return `http://127.0.0.1:${String(this.端口值)}`
  }

  public 正在运行(): boolean {
    return this.服务器?.listening === true
  }

  /** 发布新版本: 之后的请求从新目录返回. 服务器上只放最新版本, 历史版本留在用户浏览器里 */
  public 切换站点(站点目录: string): void {
    this.站点目录 = path.resolve(站点目录)
  }

  /** 模拟断网: 关闭监听并断开所有连接, 之后的请求会连接被拒绝 */
  public async 停止(): Promise<void> {
    let 服务器 = this.服务器
    this.服务器 = undefined
    if (服务器 === undefined || 服务器.listening === false) return
    await new Promise<void>((完成): void => {
      服务器.close((): void => 完成())
      服务器.closeAllConnections()
    })
  }

  /** 模拟恢复网络: 沿用同一个端口重新监听 */
  public async 重新启动(): Promise<void> {
    if (this.正在运行()) return
    await this.监听(this.端口值)
  }

  /** 彻底关闭 (流程结束, 含失败) */
  public async 关闭(): Promise<void> {
    存活服务们.delete(this)
    await this.停止()
  }

  public 强制关闭(): void {
    this.服务器?.close()
    this.服务器?.closeAllConnections()
  }
}
