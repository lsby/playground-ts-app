import http from 'node:http'
import type { Socket } from 'node:net'

// 崩溃钩子: 让浏览器精确停在某个时刻, 再由测试进程杀掉它.
// 做法: 一段注入脚本 (页面用初始化脚本, Worker 用构建时前置到 Worker 脚本开头) 包装 IndexedDB 的写入, 提交完成, 数据库创建删除和
// 升级广播, 在关键时刻向测试进程里的钩子服务发一个 *同步* XHR. 服务端对布防过的事件既不响应也不关连接, 于是发出请求的线程
// 被卡在那一行, 同时通知测试进程 SIGKILL 浏览器. 事件名里带着动作和阶段, 所以崩溃发生在 "确切的时刻" 而不是靠固定时间猜.
// 同步 XHR 在页面和 Worker 里都能用; 钩子服务在另一个端口 (跨源), 启动器不会拦截它

/**
 * 事件名:
 *  写入:日志:<阶段>          升级日志写入某阶段 (调用时, 事务尚未提交)
 *  落盘:日志:<阶段>          包含这次写入的事务已提交
 *  写入:指针:<版本> / 落盘:指针:<版本>
 *  写入:槽登记:<原因> / 落盘:槽登记:<原因>
 *  写入:版本登记:<版本> / 落盘:版本登记:<版本>
 *  写入:缓存:<缓存名>:<序号>                   (版本缓存 <项目标识>-app-* 的 Cache.put, 只上报前几次和每 20 次; 安装包安装在页面里写缓存)
 *  写入:日志删除 / 落盘:日志删除
 *  槽库打开:<库名> / 删库:<库名>              (数据库槽的 IndexedDB 库, 库名 <项目短哈希>-slot-*.db)
 *  写入:槽块:<库名>:<序号> / 落盘:槽块:<库名>:<序号>   (数据库文件的块写入, 只上报前几次和每 200 次)
 *  广播:阶段:<阶段> / 广播:请退出 / 广播:版本已切换
 */
function 生成钩子脚本(端口: number): string {
  return `(function () {
  var G = globalThis;
  if (G.__离线测试钩子已安装 === true) return;
  G.__离线测试钩子已安装 = true;
  var 端口 = ${String(端口)};
  var 是页面 = typeof window !== 'undefined' && G === window;
  var 来源 = (是页面 ? 'page:' : 'worker:') + String((G.location && G.location.pathname) || '').split('/').pop();
  function 通知(名称) {
    try {
      var 请求 = new XMLHttpRequest();
      请求.open('GET', 'http://127.0.0.1:' + 端口 + '/hook?name=' + encodeURIComponent(名称) + '&src=' + encodeURIComponent(来源), false);
      请求.send();
    } catch (错误) {}
  }
  var 块计数 = {};
  var 落盘计数 = {};
  var 待落盘 = new WeakMap();
  var 已报告库 = {};
  function 是槽库(库名) { return typeof 库名 === 'string' && /^[0-9a-f]{14}-slot-[0-9a-f]{32}\\.db$/.test(库名); }
  function 描述写入(库名, 表名, 值, 键) {
    if (typeof 库名 === 'string' && /-offline$/.test(库名)) {
      if (表名 === 'kv') {
        if (键 === 'upgrade-journal') return '日志:' + (值 && 值.stage);
        if (键 === 'current') return '指针:' + (值 && 值.version);
      }
      if (表名 === 'slots') return '槽登记:' + (值 && 值.reason);
      if (表名 === 'versions') return '版本登记:' + (值 && 值.version);
    }
    return null;
  }
  function 登记写入(事务, 名称) {
    var 列表 = 待落盘.get(事务);
    if (列表 === undefined) {
      列表 = [];
      待落盘.set(事务, 列表);
    }
    列表.push(名称);
  }
  if (typeof IDBDatabase !== 'undefined') {
    var 原事务 = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function () {
      var 事务 = 原事务.apply(this, arguments);
      var 库名 = this.name;
      事务.addEventListener('complete', function () {
        var 列表 = 待落盘.get(事务);
        if (列表 !== undefined) for (var i = 0; i < 列表.length; i++) 通知('落盘:' + 列表[i]);
        if (是槽库(库名)) {
          var n = (落盘计数[库名] = (落盘计数[库名] || 0) + 1);
          if (n <= 8 || n % 200 === 0) 通知('落盘:槽块:' + 库名 + ':' + n);
        }
      });
      return 事务;
    };
    var 原put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (值, 键) {
      var 库名 = this.transaction.db.name;
      var 名称 = 描述写入(库名, this.name, 值, 键);
      if (名称 !== null) {
        登记写入(this.transaction, 名称);
        通知('写入:' + 名称);
      } else if (是槽库(库名) && this.name === 'blocks') {
        var n = (块计数[库名] = (块计数[库名] || 0) + 1);
        if (n <= 8 || n % 200 === 0) 通知('写入:槽块:' + 库名 + ':' + n);
      }
      return 原put.apply(this, arguments);
    };
    var 原删除 = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (键) {
      var 库名 = this.transaction.db.name;
      if (typeof 库名 === 'string' && /-offline$/.test(库名) && this.name === 'kv' && 键 === 'upgrade-journal') {
        登记写入(this.transaction, '日志删除');
        通知('写入:日志删除');
      }
      return 原删除.apply(this, arguments);
    };
    var 原打开 = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (名称) {
      if (是槽库(名称) && 已报告库[名称] !== true) {
        已报告库[名称] = true;
        通知('槽库打开:' + 名称);
      }
      return 原打开.apply(this, arguments);
    };
    var 原删库 = IDBFactory.prototype.deleteDatabase;
    IDBFactory.prototype.deleteDatabase = function (名称) {
      if (是槽库(名称)) 通知('删库:' + 名称);
      return 原删库.apply(this, arguments);
    };
  }
  if (typeof Cache !== 'undefined' && typeof CacheStorage !== 'undefined') {
    var 缓存名表 = new WeakMap();
    var 缓存写入计数 = {};
    var 原缓存打开 = CacheStorage.prototype.open;
    CacheStorage.prototype.open = function (名称) {
      return 原缓存打开.apply(this, arguments).then(function (缓存) {
        缓存名表.set(缓存, 名称);
        return 缓存;
      });
    };
    var 原缓存put = Cache.prototype.put;
    Cache.prototype.put = function () {
      var 名称 = 缓存名表.get(this);
      if (typeof 名称 === 'string' && 名称.indexOf('-app-') >= 0) {
        var n = (缓存写入计数[名称] = (缓存写入计数[名称] || 0) + 1);
        if (n <= 8 || n % 20 === 0) 通知('写入:缓存:' + 名称 + ':' + n);
      }
      return 原缓存put.apply(this, arguments);
    };
  }
  if (typeof BroadcastChannel !== 'undefined') {
    var 原发送 = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (消息) {
      if (消息 !== null && typeof 消息 === 'object') {
        if (消息.type === '阶段变化') 通知('广播:阶段:' + 消息.stage);
        else if (消息.type === '请退出') 通知('广播:请退出');
        else if (消息.type === '版本已切换') 通知('广播:版本已切换');
      }
      return 原发送.apply(this, arguments);
    };
  }
})();
`
}

export type 钩子事件 = { 名称: string; 来源: string; 序号: number }

type 布防 = { 匹配: RegExp; 到达: (事件: 钩子事件) => void; 可继续: boolean }

/** 进程内的钩子服务. 监听端口在进程内固定 (构建时已写进 Worker 脚本), 进程退出时随之关闭 */
export class 崩溃钩子服务 {
  private static 实例: Promise<崩溃钩子服务> | undefined

  public static 获得(): Promise<崩溃钩子服务> {
    崩溃钩子服务.实例 ??= 崩溃钩子服务.创建()
    return 崩溃钩子服务.实例
  }

  private static async 创建(): Promise<崩溃钩子服务> {
    let 服务 = new 崩溃钩子服务()
    await new Promise<void>((完成, 失败): void => {
      服务.服务器.once('error', 失败)
      服务.服务器.listen(0, '127.0.0.1', (): void => 完成())
    })
    let 地址 = 服务.服务器.address()
    if (地址 === null || typeof 地址 === 'string') throw new Error('崩溃钩子服务没有得到端口')
    服务.端口值 = 地址.port
    // 只是测试辅助, 不能让进程因它没关而挂着
    服务.服务器.unref()
    return 服务
  }

  private 端口值 = 0
  private 序号 = 0
  private 布防们: 布防[] = []
  private 挂住的连接 = new Set<Socket>()
  private 等待继续: http.ServerResponse[] = []
  private 延迟们: Array<{ 匹配: RegExp; 毫秒: number }> = []
  public 事件们: 钩子事件[] = []
  private readonly 服务器: http.Server

  private constructor() {
    this.服务器 = http.createServer((请求, 响应): void => {
      let 地址 = new URL(请求.url ?? '/', 'http://127.0.0.1')
      let 事件: 钩子事件 = {
        名称: 地址.searchParams.get('name') ?? '',
        来源: 地址.searchParams.get('src') ?? '',
        序号: ++this.序号,
      }
      this.事件们.push(事件)
      let 延迟 = this.延迟们.find((项): boolean => 项.匹配.test(事件.名称))
      if (延迟 !== undefined) {
        // 慢速模式: 延后响应, 发出同步请求的线程在这段时间里被卡住 (用来模拟很慢的设备)
        setTimeout((): void => {
          响应.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok')
        }, 延迟.毫秒)
        return
      }
      let 命中 = this.布防们.find((项): boolean => 项.匹配.test(事件.名称))
      if (命中 !== undefined) {
        // 一次性: 命中后撤防. 不响应, 请求方被卡在同步 XHR 上, 直到浏览器被杀掉
        this.布防们 = this.布防们.filter((项): boolean => 项 !== 命中)
        this.挂住的连接.add(请求.socket)
        // 暂停点: 响应留着, 等测试调用 继续 再放行 (期间发出请求的线程一直被卡住)
        if (命中.可继续 === true) this.等待继续.push(响应)
        命中.到达(事件)
        return
      }
      响应.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok')
    })
  }

  public 端口(): number {
    return this.端口值
  }

  /** 构建 Worker 变体时前置到脚本开头的钩子脚本 (含本进程的钩子端口) */
  public 钩子脚本(): string {
    return 生成钩子脚本(this.端口值)
  }

  /** 布防: 第一个名称匹配的事件到达时, 卡住发出它的线程, 并返回该事件. 同一时刻只用一个布防 */
  public 布防并等待(匹配: RegExp): { 到达: Promise<钩子事件> } {
    let 到达 = new Promise<钩子事件>((完成): void => {
      this.布防们.push({ 匹配, 到达: 完成, 可继续: false })
    })
    return { 到达 }
  }

  /** 暂停点: 同 布防并等待, 但事件到达后线程只是暂停, 测试做完想做的事 (例如强制停掉 Service Worker) 后调用 继续 放行 */
  public 布防暂停(匹配: RegExp): { 到达: Promise<钩子事件>; 继续: () => void } {
    let 到达 = new Promise<钩子事件>((完成): void => {
      this.布防们.push({ 匹配, 到达: 完成, 可继续: true })
    })
    return {
      到达,
      继续: (): void => {
        for (let 响应 of this.等待继续.splice(0))
          响应.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok')
      },
    }
  }

  /** 慢速模式: 名称匹配的事件每次都被延后响应指定毫秒 (卡住发出它的线程), 直到 重置 */
  public 设置延迟(匹配: RegExp, 毫秒: number): void {
    this.延迟们.push({ 匹配, 毫秒 })
  }

  /** 每条场景开始 (和浏览器被杀之后) 调用: 清空事件, 撤掉所有布防, 断开被卡住的连接 */
  public 重置(): void {
    this.布防们 = []
    this.延迟们 = []
    this.事件们 = []
    this.序号 = 0
    for (let 连接 of this.挂住的连接) 连接.destroy()
    this.挂住的连接.clear()
    this.等待继续 = []
  }
}

/** 构建 Worker 变体用: 在脚本最前面插入钩子脚本 (模块脚本里 import 之前的普通语句合法, 并且在其余代码执行前运行) */
export function 前置钩子脚本(原脚本: string, 钩子脚本: string): string {
  return `${钩子脚本}\n${原脚本}`
}
