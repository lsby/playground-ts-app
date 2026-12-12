import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import type { 浏览器测试引擎 } from '../../../src/model/browser-test'
import { 登录令牌存储键 } from '../../../src/web/global/manager/api-token-key'
import { 升级意图存储键, 回退意图存储键, 运行锁名 } from '../../../src/web/offline/offline-protocol'

// 页面里的辅助脚本都用字符串书写: tsx 的 keepNames 会给函数里的命名局部函数插入 __name, 浏览器里找不到它.
// 业务打包后拿不到离线管理器模块, 所以按它的实际机制写入一次性意图 (sessionStorage) 再跳转, 效果与用户点按钮相同

// 页面辅助只用到引擎的这些能力: 框架的浏览器测试引擎满足它, 真实崩溃测试用持久浏览器目录启动的 Playwright 页面 (见 offline-test-browser.ts) 也实现它
export type 离线测试引擎 = Pick<
  浏览器测试引擎,
  '导航' | '断言' | '获得地址' | '按角色' | '定位' | '验证可见' | '点击' | '输入' | '等待地址' | '添加初始化脚本'
>

export type 框架库快照 = z.infer<typeof 框架库快照模式>

let 槽模式 = z.object({ id: z.string(), version: z.string(), reason: z.string(), fileName: z.string() }).passthrough()
export let 框架库快照模式 = z
  .object({
    存在: z.boolean(),
    指针: z.object({ version: z.string(), slotId: z.string() }).passthrough().nullable(),
    升级日志: z.object({ id: z.string(), stage: z.string(), toVersion: z.string() }).passthrough().nullable(),
    版本们: z.array(z.string()),
    // 版本登记里承认的缓存名 (旧启动器留下的登记没有 cacheName, 为 null)
    登记缓存们: z.array(z.object({ version: z.string(), cacheName: z.string().nullable() }).strict()),
    槽们: z.array(槽模式),
    运行日志们: z.array(z.object({ source: z.string(), level: z.string(), message: z.string() }).passthrough()),
    维护日志们: z.array(z.object({ operation: z.string(), detail: z.string(), success: z.boolean() }).passthrough()),
    缓存名们: z.array(z.string()),
  })
  .strict()

export let 读取框架库脚本 = `async (_元素, 库名) => {
  let 缓存名们 = await caches.keys()
  let 库 = await new Promise((完成, 失败) => {
    let 请求 = indexedDB.open(库名)
    let 不存在 = false
    请求.onupgradeneeded = () => { 不存在 = true; 请求.transaction.abort() }
    请求.onsuccess = () => 完成(请求.result)
    请求.onerror = () => { if (不存在) 完成(null); else 失败(请求.error) }
  })
  if (库 === null) return { 存在: false, 指针: null, 升级日志: null, 版本们: [], 登记缓存们: [], 槽们: [], 运行日志们: [], 维护日志们: [], 缓存名们 }
  let 读全部 = (表) => new Promise((完成, 失败) => {
    let 请求 = 库.transaction(表, 'readonly').objectStore(表).getAll()
    请求.onsuccess = () => 完成(请求.result)
    请求.onerror = () => 失败(请求.error)
  })
  let 读键 = (键) => new Promise((完成, 失败) => {
    let 请求 = 库.transaction('kv', 'readonly').objectStore('kv').get(键)
    请求.onsuccess = () => 完成(请求.result === undefined ? null : 请求.result)
    请求.onerror = () => 失败(请求.error)
  })
  let 结果 = {
    存在: true,
    指针: await 读键('current'),
    升级日志: await 读键('upgrade-journal'),
    版本们: (await 读全部('versions')).map((登记) => 登记.version),
    登记缓存们: (await 读全部('versions')).map((登记) => ({ version: 登记.version, cacheName: 登记.cacheName ?? null })),
    槽们: await 读全部('slots'),
    运行日志们: await 读全部('logs'),
    维护日志们: await 读全部('maintenance-logs'),
    缓存名们,
  }
  库.close()
  return 结果
}`

// 只接管 confirm 和 prompt (大文件测试用: 下载交给 Playwright 的下载事件, 不在页面里读成 base64)
export let 基础初始化脚本源码 = `
window.confirm = () => true;
window.prompt = () => {
  let 队列 = JSON.parse(sessionStorage.getItem('offline-test-prompt-queue') ?? '[]');
  let 值 = 队列.shift();
  sessionStorage.setItem('offline-test-prompt-queue', JSON.stringify(队列));
  return 值 === undefined ? null : 值;
};
// 测试注入: sessionStorage 里 offline-test-fail-token-clear 为 1 时, 清除登录令牌的 localStorage.removeItem 抛出 SecurityError
// (模拟存储被禁用), 用来验证提交之后的收尾失败不会影响已生效的操作
let 原移除 = Storage.prototype.removeItem;
Storage.prototype.removeItem = function (键) {
  if (this === window.localStorage && sessionStorage.getItem('offline-test-fail-token-clear') === '1' && String(键).endsWith('-api-token'))
    throw new DOMException('测试注入: 禁止清除登录令牌', 'SecurityError');
  return 原移除.call(this, 键);
};
`

export let 初始化脚本源码 = `${基础初始化脚本源码}
window.__测试下载 = [];
// 模拟升级中途断电/关闭浏览器: 升级页广播到指定阶段时, 当前页面立刻跳到空白页 (标志只生效一次)
let 原发送 = BroadcastChannel.prototype.postMessage;
BroadcastChannel.prototype.postMessage = function (消息) {
  try {
    let 杀死阶段 = sessionStorage.getItem('offline-test-kill-stage');
    if (杀死阶段 !== null && 消息 !== null && typeof 消息 === 'object' && 消息.type === '阶段变化' && 消息.stage === 杀死阶段) {
      sessionStorage.removeItem('offline-test-kill-stage');
      location.href = 'about:blank';
    }
  } catch (错误) {
    console.error('测试断电钩子失败', 错误);
  }
  return 原发送.call(this, 消息);
};
let 原点击 = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.hasAttribute('download') && this.href.startsWith('blob:')) {
    let 文件名 = this.getAttribute('download');
    fetch(this.href).then((响应) => 响应.blob()).then((内容) => new Promise((完成) => {
      let 读取器 = new FileReader();
      读取器.onload = () => 完成(String(读取器.result).split(',')[1]);
      读取器.readAsDataURL(内容);
    })).then((base64) => window.__测试下载.push({ 文件名, base64 }));
    return;
  }
  return 原点击.call(this);
};
`

/** 在页面里执行一段字符串形式的函数 (第一个参数是 html 元素), 结果经模式校验 */
export async function 在页面求值<T>(
  引擎: 离线测试引擎,
  函数源码: string,
  模式: z.ZodType<T>,
  参数?: unknown,
): Promise<T> {
  // 字符串只会被当作表达式求值, 所以把函数源码和 JSON 参数拼成一次调用; 返回 Promise 时 Playwright 会等待它
  let 表达式 = `(${函数源码})(null, ${JSON.stringify(参数 ?? null)})`
  let 结果: unknown = await 引擎.定位('html').evaluate(表达式)
  return 模式.parse(结果)
}

/** 每个浏览器会话开头调用一次: confirm 一律确认, prompt 从队列取值, 捕获文件下载 */
export async function 准备测试页面(引擎: 离线测试引擎): Promise<void> {
  // addInitScript 接收函数, 这里用 Function 构造器把字符串脚本包成函数, 避开 tsx 对局部函数的改写
  await 引擎.添加初始化脚本(new Function(初始化脚本源码) as () => void)
}

export async function 设置prompt队列(引擎: 离线测试引擎, 队列: string[]): Promise<void> {
  await 在页面求值(
    引擎,
    `(_元素, 队列) => { sessionStorage.setItem('offline-test-prompt-queue', JSON.stringify(队列)); return true }`,
    z.literal(true),
    队列,
  )
}

/** 让之后的升级在广播到某个阶段时, 当前页面立刻跳到空白页, 效果等同升级中途关闭浏览器或断电 */
export async function 设置升级中断阶段(引擎: 离线测试引擎, 阶段: string): Promise<void> {
  await 在页面求值(
    引擎,
    `(_元素, 阶段) => { sessionStorage.setItem('offline-test-kill-stage', 阶段); return true }`,
    z.literal(true),
    阶段,
  )
}

export async function 关闭弹窗(引擎: 离线测试引擎, 名称: string): Promise<void> {
  await 在页面求值(
    引擎,
    `(_元素, 名称) => { let 弹窗 = window.open('', 名称); if (弹窗 !== null) 弹窗.close(); return true }`,
    z.literal(true),
    名称,
  )
}

export async function 读取框架库(引擎: 离线测试引擎): Promise<框架库快照> {
  return await 在页面求值(引擎, 读取框架库脚本, 框架库快照模式, `${项目标识}-offline`)
}

/** 页面加载过程中读取可能因为导航失败, 轮询时用它把这类失败当作 "还没好" */
export async function 尝试读取框架库(引擎: 离线测试引擎): Promise<框架库快照 | undefined> {
  try {
    return await 读取框架库(引擎)
  } catch {
    return undefined
  }
}

export type 页面状态 = { 地址: string; 被启动器控制: boolean; 有登录令牌: boolean; 注册数: number }

export async function 读取页面状态(引擎: 离线测试引擎): Promise<页面状态> {
  return await 在页面求值(
    引擎,
    `async (_元素, 令牌键) => ({
      地址: location.href,
      被启动器控制: navigator.serviceWorker.controller !== null,
      有登录令牌: localStorage.getItem(令牌键) !== null,
      注册数: (await navigator.serviceWorker.getRegistrations()).length,
    })`,
    z.object({ 地址: z.string(), 被启动器控制: z.boolean(), 有登录令牌: z.boolean(), 注册数: z.number() }).strict(),
    登录令牌存储键,
  )
}

/** 业务版本目录里的地址, 例如 http://127.0.0.1:1234/offline-test/v/1.0.0/index.html -> 1.0.0 */
export function 解析地址中的版本(地址: string): string | undefined {
  return /\/v\/(\d+\.\d+\.\d+)\//u.exec(地址)?.[1]
}

/**
 * 在页面里写入一次性意图 (只写 sessionStorage, 不跳转). 调用前一步常常还在跳转 (例如进入当前版本后又被登录检查转到登录页),
 * 遇到 "执行环境销毁" 时稍后重试; 写入的意图每次相同, 重复写入没有副作用.
 * 跳转由测试进程发起, 不在页面脚本里 setTimeout 跳转: 否则跳转可能在求值结果返回前开始, 被误判为失败而重试,
 * 重试会打断已经开始的升级或回退
 */
async function 写入意图(引擎: 离线测试引擎, 键: string, 值: unknown): Promise<void> {
  for (let 次数 = 1; ; 次数++) {
    try {
      await 在页面求值(
        引擎,
        `(_元素, 参数) => { sessionStorage.setItem(参数.键, JSON.stringify(参数.值)); return true }`,
        z.literal(true),
        { 键, 值 },
      )
      return
    } catch (错误) {
      let 是跳转途中 = 错误 instanceof Error && 错误.message.includes('Execution context was destroyed')
      if (是跳转途中 === false || 次数 >= 5) throw 错误
      await new Promise<void>((完成): void => void setTimeout(完成, 500))
    }
  }
}

/** 写入升级意图并跳转到升级页 (与 离线管理器.升级 一致) */
export async function 发起升级(引擎: 离线测试引擎, 站点根: string, 目标版本: string, 空数据库: boolean): Promise<void> {
  await 写入意图(引擎, 升级意图存储键, { to: 目标版本, empty: 空数据库, at: Date.now() })
  let 地址 = new URL('upgrade.html', 站点根)
  地址.searchParams.set('to', 目标版本)
  地址.searchParams.set('empty', 空数据库 === true ? '1' : '0')
  await 引擎.导航(地址.href, { waitUntil: 'domcontentloaded' })
}

/** 写入回退意图并跳转到恢复页 (与 离线管理器.回退 一致) */
export async function 发起回退(引擎: 离线测试引擎, 站点根: string, 槽id: string): Promise<void> {
  await 写入意图(引擎, 回退意图存储键, { slotId: 槽id, at: Date.now() })
  let 地址 = new URL('recovery.html', 站点根)
  地址.searchParams.set('rollback', 槽id)
  await 引擎.导航(地址.href, { waitUntil: 'domcontentloaded' })
}

/** 打开一个同源弹窗 (第二个标签页). 弹窗在主页面跳转后仍然存活, 之后用同名 window.open('', 名称) 取回句柄 */
export async function 打开弹窗(引擎: 离线测试引擎, 名称: string, 地址: string): Promise<void> {
  await 在页面求值(引擎, `(_元素, 参数) => window.open(参数.地址, 参数.名称) !== null`, z.literal(true), { 名称, 地址 })
}

/** 在已打开的弹窗里执行函数源码 (无参), 返回可序列化的结果. 弹窗不存在时返回 undefined */
export async function 弹窗求值<T>(
  引擎: 离线测试引擎,
  名称: string,
  函数源码: string,
  模式: z.ZodType<T>,
): Promise<T | undefined> {
  let 结果: unknown
  try {
    结果 = await 在页面求值(
      引擎,
      `(_元素, 参数) => {
        let 弹窗 = window.open('', 参数.名称)
        if (弹窗 === null || 弹窗.closed) return null
        return 弹窗.eval('(' + 参数.源码 + ')()')
      }`,
      z.unknown(),
      { 名称, 源码: 函数源码 },
    )
  } catch {
    // 主页面正在跳转或弹窗正在刷新时读不到, 当作 "暂时没有", 由调用方轮询
    return undefined
  }
  if (结果 === null) return undefined
  return 模式.parse(结果)
}

export async function 取弹窗版本(引擎: 离线测试引擎, 名称: string): Promise<string | undefined> {
  let 地址 = await 读取弹窗地址(引擎, 名称)
  return 地址 === undefined ? undefined : 解析地址中的版本(地址)
}

export async function 读取弹窗地址(引擎: 离线测试引擎, 名称: string): Promise<string | undefined> {
  return await 弹窗求值(引擎, 名称, `() => location.href`, z.string())
}

/** 业务页面冻结时显示的遮罩 (Shadow DOM 里的 alertdialog) 文字; 没有遮罩返回空字符串 */
export let 读取遮罩文字源码 = `() => {
  let 结果 = ''
  for (let 元素 of document.documentElement.children) {
    let 对话框 = 元素.shadowRoot === null ? null : 元素.shadowRoot.querySelector('[role="alertdialog"]')
    if (对话框 !== null) 结果 = 对话框.textContent ?? ''
  }
  return 结果
}`

export async function 读取运行锁持有数(引擎: 离线测试引擎): Promise<number> {
  return await 在页面求值(
    引擎,
    `async (_元素, 锁名) => {
      let 状态 = await navigator.locks.query()
      return 状态.held.filter((项) => 项.name === 锁名 && 项.mode === 'shared').length
    }`,
    z.number(),
    运行锁名,
  )
}

/** 让一个同源 about:blank 弹窗永久持有运行锁 (shared), 且不响应 "请退出" (模拟卡死的页面) */
export async function 打开占锁弹窗(引擎: 离线测试引擎, 名称: string): Promise<void> {
  await 在页面求值(
    引擎,
    `(_元素, 参数) => {
      let 弹窗 = window.open('about:blank', 参数.名称)
      if (弹窗 === null) return false
      弹窗.document.open()
      弹窗.document.write('<script>navigator.locks.request(' + JSON.stringify(参数.锁名) + ', { mode: "shared" }, () => new Promise(() => {}))<\\/script>')
      弹窗.document.close()
      return true
    }`,
    z.literal(true),
    { 名称, 锁名: 运行锁名 },
  )
}

/** 取走页面里捕获到的下载文件 (恢复页导出备份, 诊断包等) */
export async function 取下载文件(引擎: 离线测试引擎, 文件名前缀: string): Promise<Buffer> {
  let 下载们 = z.array(z.object({ 文件名: z.string(), base64: z.string() }).strict())
  let 结果: Buffer | undefined
  await 引擎.断言
    .poll(
      async (): Promise<boolean> => {
        let 列表 = await 在页面求值(引擎, `() => window.__测试下载`, 下载们)
        let 命中 = 列表.find((项): boolean => 项.文件名.startsWith(文件名前缀))
        结果 = 命中 === undefined ? undefined : Buffer.from(命中.base64, 'base64')
        return 命中 !== undefined
      },
      { timeout: 15000, message: `没有捕获到下载文件 ${文件名前缀}` },
    )
    .toBe(true)
  if (结果 === undefined) throw new Error(`没有捕获到下载文件 ${文件名前缀}`)
  return 结果
}

/** 把某个版本缓存里的几个页面换成永远不会启动业务代码的空白页 (模拟业务版本坏了) */
export async function 损坏版本缓存里的页面(引擎: 离线测试引擎, 版本: string, 页面们: string[]): Promise<number> {
  return await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      // 版本缓存名以版本登记里的 cacheName 为准
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 登记 = await new Promise((完成, 失败) => {
        let 取 = 库.transaction('versions', 'readonly').objectStore('versions').get(参数.版本)
        取.onsuccess = () => 完成(取.result)
        取.onerror = () => 失败(取.error)
      })
      库.close()
      let 缓存 = await caches.open(登记.cacheName)
      let 数量 = 0
      for (let 请求 of await 缓存.keys()) {
        if (!参数.页面们.some((页面) => 请求.url.endsWith('/v/' + 参数.版本 + '/' + 页面))) continue
        await 缓存.put(请求, new Response('<!doctype html><html><head><meta charset="utf-8"></head><body>blank</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }))
        数量 += 1
      }
      return 数量
    }`,
    z.number(),
    { 库名: `${项目标识}-offline`, 版本, 页面们 },
  )
}

/** 缓存名列表里属于某个版本的版本缓存 (新旧两种命名: <项目标识>-app-<版本> 和带生成 id 的 <项目标识>-app-<版本>-<id>); 不给版本则返回全部版本缓存 */
export function 筛选版本缓存(缓存名们: string[], 版本?: string): string[] {
  let 模式 = new RegExp(
    `^${项目标识}-app-${版本 === undefined ? '\\d+\\.\\d+\\.\\d+' : 版本.replaceAll('.', '\\.')}(?:-[0-9a-f]{32})?$`,
    'u',
  )
  return 缓存名们.filter((名): boolean => 模式.test(名)).sort()
}

export type 按钮排版 = {
  按钮数: number
  最高: number
  最矮: number
  换行的按钮们: string[]
  页面横向溢出: boolean
  有表格需要横向滚动: boolean
}

/** 外壳页 (恢复页, 升级页) 上所有按钮的排版: 单行文字的按钮高度应一致; 文字被挤成多行时按钮会变高, 或文字行数大于 1 */
export async function 读取按钮排版(引擎: 离线测试引擎): Promise<按钮排版> {
  return await 在页面求值(
    引擎,
    `() => {
      let 按钮们 = [...document.querySelectorAll('main button')].filter((按钮) => 按钮.getBoundingClientRect().height > 0)
      let 换行的按钮们 = []
      let 高度们 = []
      for (let 按钮 of 按钮们) {
        高度们.push(Math.round(按钮.getBoundingClientRect().height))
        let 范围 = document.createRange()
        范围.selectNodeContents(按钮)
        // 文字占的行数: 范围的矩形里不同的 top 数量
        let 行们 = new Set([...范围.getClientRects()].map((矩形) => Math.round(矩形.top)))
        if (行们.size > 1) 换行的按钮们.push(按钮.textContent)
      }
      return {
        按钮数: 按钮们.length,
        最高: Math.max(0, ...高度们),
        最矮: Math.min(...高度们),
        换行的按钮们,
        页面横向溢出: document.documentElement.scrollWidth > window.innerWidth + 1,
        有表格需要横向滚动: [...document.querySelectorAll('main table')].some((表格) => 表格.parentElement.scrollWidth > 表格.parentElement.clientWidth + 1),
      }
    }`,
    z
      .object({
        按钮数: z.number(),
        最高: z.number(),
        最矮: z.number(),
        换行的按钮们: z.array(z.string()),
        页面横向溢出: z.boolean(),
        有表格需要横向滚动: z.boolean(),
      })
      .strict(),
  )
}

let 卡住页面文件名 = 'frozen.txt'

/**
 * 在某个版本的缓存里放一个纯文本文件 (不是 HTML, 启动器不会给它注入运行锁引导脚本), 地址形如 v/<版本>/frozen.txt.
 * 用它当作 "没有引导脚本, 收不到广播和探测" 的业务窗口; 放入 (放入=true) 和移除 (放入=false) 都用这个函数
 */
export async function 设置卡住页面文件(引擎: 离线测试引擎, 站点根: string, 版本: string, 放入: boolean): Promise<void> {
  await 在页面求值(
    引擎,
    `async (_元素, 参数) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      let 登记 = await new Promise((完成, 失败) => {
        let 取 = 库.transaction('versions', 'readonly').objectStore('versions').get(参数.版本)
        取.onsuccess = () => 完成(取.result)
        取.onerror = () => 失败(取.error)
      })
      库.close()
      let 缓存 = await caches.open(登记.cacheName)
      let 地址 = new URL('v/' + 参数.版本 + '/' + 参数.文件名, 参数.根).href
      if (参数.放入) await 缓存.put(地址, new Response('frozen', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }))
      else await 缓存.delete(地址)
      return true
    }`,
    z.literal(true),
    { 库名: `${项目标识}-offline`, 版本, 根: 站点根, 文件名: 卡住页面文件名, 放入 },
  )
}

/**
 * 打开一个窗口地址在业务版本目录下 (启动器认作业务页面) 但没有运行锁引导脚本的弹窗, 并让它持有运行锁:
 * 收不到 "请退出" 也不回复启动器的探测, 模拟被 iOS 冻结的后台页面. 需要先 设置卡住页面文件
 */
export async function 打开卡住的业务页面弹窗(
  引擎: 离线测试引擎,
  名称: string,
  站点根: string,
  版本: string,
): Promise<void> {
  await 打开弹窗(引擎, 名称, new URL(`v/${版本}/${卡住页面文件名}`, 站点根).href)
  await 引擎.断言
    .poll(
      async (): Promise<boolean> =>
        (await 弹窗求值(
          引擎,
          名称,
          `() => document.readyState === 'complete' && location.pathname.endsWith('/${卡住页面文件名}')`,
          z.boolean(),
        )) === true,
      { timeout: 20000, message: `弹窗 ${名称} 没有加载完成` },
    )
    .toBe(true)
  await 弹窗求值(
    引擎,
    名称,
    `() => { navigator.locks.request(${JSON.stringify(运行锁名)}, { mode: 'shared' }, () => new Promise(() => {})); return true }`,
    z.boolean(),
  )
}

/** 把页面里所有超宽的表格滚到最右边 (手机宽度下看操作列) */
export async function 把表格滚到最右(引擎: 离线测试引擎): Promise<void> {
  await 在页面求值(
    引擎,
    `() => {
      for (let 表格 of document.querySelectorAll('main table')) 表格.parentElement.scrollLeft = 表格.parentElement.scrollWidth
      return true
    }`,
    z.literal(true),
  )
}
