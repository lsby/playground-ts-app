import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 创建元素 } from '../global/tools/create-element'
import { 派发离线事件 } from './offline-events'
import {
  从路径解析版本,
  升级消息模式,
  升级频道名,
  校验查询参数名,
  运行锁名,
  运行锁控制句柄,
  运行锁控制句柄名,
} from './offline-protocol'
import { 离线存储 } from './offline-store'

// 业务标签页在升级和回退中的协作: 持有运行锁 (shared), 收到 "请退出" 后冻结本地接口, 终止 API Worker, 释放运行锁并显示遮罩;
// 之后重新排队等运行锁 (排在升级页的独占请求后面), 拿到时说明升级已结束或已取消.
// 运行锁由启动器注入的内联脚本在任何业务脚本之前取得 (见 launcher-run-lock-script.ts), 本模块初始化时接管它.
// 每次成功取得共享锁 (无论之前是否冻结过) 都核对页面版本与当前指针, 不一致就终止 Worker 并刷新; 并执行页面注册的 "取得锁后" 回调

let 重新排队延迟毫秒 = 200
// 冻结期间排队等运行锁时, 每隔这么久放弃并重新排队一次.
// 原因: 浏览器 (已在 Chromium 实测) 在排在前面的独占请求因超时被中止后, 不会重新处理排在它后面的共享请求, 会一直卡住
let 排队刷新间隔毫秒 = 15000

let 页面版本 = 从路径解析版本(location.pathname)
let 已启动 = false
let 冻结中 = false
let 已切换 = false
let 释放运行锁: (() => void) | undefined
let 当前排队: AbortController | undefined
let 遮罩宿主: HTMLElement | undefined
let 存储: 离线存储 | undefined
let 取得锁后回调: (() => Promise<void>) | undefined
// 接管时锁还在排队: 取得锁并核对通过后调用, 放行等待运行锁的本地接口
let 标记就绪: (() => void) | undefined

let 运行锁句柄模式 = z.object({
  ready: z.custom<Promise<void>>((值) => 值 instanceof Promise),
  takeOver: z.custom<运行锁控制句柄['takeOver']>((值) => typeof 值 === 'function'),
})

function 读取内联运行锁句柄(): 运行锁控制句柄 | undefined {
  let 原始: unknown = Reflect.get(window, 运行锁控制句柄名)
  if (原始 === undefined) return undefined
  let 句柄 = 运行锁句柄模式.parse(原始)
  return { ready: 句柄.ready, takeOver: 句柄.takeOver }
}

/** 校验模式: 升级页在隐藏 iframe 中以新版本启动本页. 此模式不参与运行锁, 也不响应 "请退出" */
export function 读取校验日志id(): string | undefined {
  return new URLSearchParams(location.search).get(校验查询参数名) ?? undefined
}

function 显示遮罩(文字: string): void {
  if (遮罩宿主 !== undefined) {
    遮罩宿主.remove()
    遮罩宿主 = undefined
  }
  let 宿主 = document.createElement('div')
  let 根 = 宿主.attachShadow({ mode: 'open' })
  根.append(
    创建元素('div', {
      role: 'alertdialog',
      style: {
        position: 'fixed',
        inset: '0',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0, 0, 0, 0.45)',
        font: '14px/1.6 system-ui, sans-serif',
      },
      children: 创建元素('div', {
        textContent: 文字,
        style: {
          padding: '24px 32px',
          borderRadius: '12px',
          background: '#ffffff',
          color: '#1f2937',
          fontSize: '16px',
          boxShadow: '0 18px 48px rgba(15, 23, 42, 0.22)',
        },
      }),
    }),
  )
  document.documentElement.appendChild(宿主)
  遮罩宿主 = 宿主
}

function 移除遮罩(): void {
  遮罩宿主?.remove()
  遮罩宿主 = undefined
}

async function 冻结本地接口(): Promise<void> {
  let { 冻结纯前端接口 } = await import('../global/manager/pure-frontend-client')
  await 冻结纯前端接口()
}

async function 解冻本地接口(): Promise<void> {
  let { 解冻纯前端接口 } = await import('../global/manager/pure-frontend-client')
  解冻纯前端接口()
}

function 刷新到新版本(): void {
  已切换 = true
  显示遮罩('版本已切换, 正在刷新...')
  location.reload()
}

async function 立即终止本地接口(): Promise<void> {
  let { 立即冻结并终止纯前端接口 } = await import('../global/manager/pure-frontend-client')
  立即冻结并终止纯前端接口()
}

/** 每次成功取得共享锁后调用: 页面版本与当前指针不一致就终止 Worker 并刷新 (返回 false); 否则执行 "取得锁后" 回调 */
async function 取得共享锁后核对(): Promise<boolean> {
  存储 ??= new 离线存储(项目标识)
  let 指针 = await 存储.读当前指针()
  if (指针 !== undefined && 页面版本 !== undefined && 指针.version !== 页面版本) {
    await 立即终止本地接口()
    刷新到新版本()
    return false
  }
  await 取得锁后回调?.()
  return true
}

/** 取得共享锁后: 核对通过时, 之前冻结过的 (升级已取消, 或升级与本页版本无关) 解冻继续用 */
async function 取得共享锁后处理(): Promise<void> {
  if (已切换 === true) return
  if ((await 取得共享锁后核对()) === false) return
  if (冻结中 === true) {
    冻结中 = false
    await 解冻本地接口()
    移除遮罩()
  }
  标记就绪?.()
}

function 申请运行锁(仅立即: boolean): void {
  let 控制器 = new AbortController()
  let 定时器: ReturnType<typeof setTimeout> | undefined
  if (仅立即 === false) {
    当前排队 = 控制器
    定时器 = setTimeout(() => 控制器.abort(), 排队刷新间隔毫秒)
  }
  // ifAvailable 与 signal 不能同时使用
  let 选项: LockOptions = 仅立即 ? { mode: 'shared', ifAvailable: true } : { mode: 'shared', signal: 控制器.signal }
  navigator.locks
    .request(运行锁名, 选项, async (锁): Promise<void> => {
      clearTimeout(定时器)
      当前排队 = undefined
      if (锁 === null) {
        // 升级页正独占着运行锁: 立刻进入冻结, 并排队等它结束
        await 进入冻结()
        申请运行锁(false)
        return
      }
      await 取得共享锁后处理().catch((错误: unknown): void => console.error('取得运行锁后的核对失败', 错误))
      // 持有到页面关闭 (或收到请退出主动释放)
      await new Promise<void>((resolve) => {
        释放运行锁 = resolve
      })
    })
    .catch((错误: unknown): void => {
      clearTimeout(定时器)
      if (错误 instanceof DOMException && 错误.name === 'AbortError') {
        申请运行锁(false)
        return
      }
      console.error('申请运行锁失败', 错误)
    })
}

async function 进入冻结(): Promise<void> {
  if (冻结中 === true) return
  冻结中 = true
  显示遮罩('正在切换版本, 请稍候')
  await 冻结本地接口()
}

async function 响应请退出(): Promise<void> {
  if (冻结中 === true) return
  await 进入冻结()
  // 释放运行锁, 稍后重新排队: 此时升级页的独占请求已在队列里, 新的共享请求会排在它后面
  释放运行锁?.()
  释放运行锁 = undefined
  await new Promise<void>((resolve) => setTimeout(resolve, 重新排队延迟毫秒))
  申请运行锁(false)
}

/**
 * 页面被启动器控制时调用一次. 校验模式与不在启动器管理路径下的页面不参与.
 * 优先接管内联脚本已经取得的运行锁; 取不到句柄 (HTML 没有被注入脚本) 时自己申请
 */
export function 启动运行锁协调(选项: { 取得锁后: () => Promise<void> }): void {
  if (已启动 === true || 页面版本 === undefined || 读取校验日志id() !== undefined) return
  if ('locks' in navigator === false) throw new Error('当前浏览器不支持 Web Locks API, 无法使用离线版本')
  已启动 = true
  取得锁后回调 = 选项.取得锁后

  let 频道 = new BroadcastChannel(升级频道名)
  频道.onmessage = (事件: MessageEvent<unknown>): void => {
    let 消息 = 升级消息模式.parse(事件.data)
    switch (消息.type) {
      case '请退出':
        void 响应请退出().catch((错误: unknown): void => console.error('响应升级请退出失败', 错误))
        return
      case '阶段变化':
        派发离线事件('升级阶段变化', { 阶段: 消息.stage, 目标版本: 消息.toVersion })
        return
      case '升级取消':
        // 解冻由重新排队的运行锁触发. 独占请求已放弃时立即重新排队, 不等下一次刷新
        当前排队?.abort()
        派发离线事件('升级已取消', { 类型: 消息.kind, 说明: 消息.message })
        return
      case '版本已切换':
        派发离线事件('版本已切换', { 版本: 消息.version })
        刷新到新版本()
        return
      case '校验页启动成功':
        return
    }
  }
  let 句柄 = 读取内联运行锁句柄()
  if (句柄 === undefined) {
    console.error('页面没有启动器注入的运行锁句柄, 自行申请运行锁')
    申请运行锁(true)
    return
  }
  let 接管结果 = 句柄.takeOver()
  if (接管结果.held === true) {
    释放运行锁 = 接管结果.release
    void 取得共享锁后处理().catch((错误: unknown): void => console.error('取得运行锁后的核对失败', 错误))
    return
  }
  // 接管时锁不在手上 (升级正在进行, 或刚好有独占请求排在前面): 显示遮罩并排队, 本地接口继续等待 (不拒绝), 拿到锁并核对版本后才放行
  标记就绪 = 接管结果.markReady
  冻结中 = true
  显示遮罩('正在切换版本, 请稍候')
  申请运行锁(false)
}
