import { 项目标识 } from '../../app/meta-info'
import { 创建元素 } from '../global/tools/create-element'
import { 派发离线事件 } from './offline-events'
import { 从路径解析版本, 升级消息模式, 升级频道名, 校验查询参数名, 运行锁名 } from './offline-protocol'
import { 离线存储 } from './offline-store'

// 业务标签页在升级和回退中的协作: 持有运行锁 (shared), 收到 "请退出" 后冻结本地接口, 终止 API Worker, 释放运行锁并显示遮罩;
// 之后重新排队等运行锁 (排在升级页的独占请求后面), 拿到时说明升级已结束或已取消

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

/** 冻结期间重新拿到运行锁: 升级已结束 (版本变了就刷新) 或已取消 (解冻继续用) */
async function 升级结束后恢复(): Promise<void> {
  存储 ??= new 离线存储(项目标识)
  let 指针 = await 存储.读当前指针()
  if (指针 !== undefined && 页面版本 !== undefined && 指针.version !== 页面版本) {
    刷新到新版本()
    return
  }
  冻结中 = false
  await 解冻本地接口()
  移除遮罩()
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
      if (冻结中 === true && 已切换 === false) await 升级结束后恢复()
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

/** 页面被启动器控制时调用一次. 校验模式与不在启动器管理路径下的页面不参与 */
export function 启动运行锁协调(): void {
  if (已启动 === true || 页面版本 === undefined || 读取校验日志id() !== undefined) return
  if ('locks' in navigator === false) throw new Error('当前浏览器不支持 Web Locks API, 无法使用离线版本')
  已启动 = true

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
  申请运行锁(true)
}
