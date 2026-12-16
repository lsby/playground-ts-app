import { 组件基类 } from '../../base/base'
import { API管理器 } from '../../global/manager/api-manager'
import { 读取校验日志id } from '../../offline/offline-run-lock'

type 发出事件类型 = { 检测到未登录: null }
type 监听事件类型 = {}

let 登录校验Promise: Promise<void> | null = null

export async function 等待登录校验完成(): Promise<void> {
  if (登录校验Promise !== null) {
    await 登录校验Promise
  }
}

export class 检查登录组件 extends 组件基类<发出事件类型, 监听事件类型> {
  static {
    this.注册组件('lsby-login-check', this)
  }

  protected override async 当加载时(): Promise<void> {
    let 完成回调: () => void = () => {}
    登录校验Promise = new Promise<void>((resolve) => {
      完成回调 = resolve
    })
    try {
      let 结果 = await API管理器.请求postJson并处理错误('/api/project/is-login', {}, { 信号: this.渲染信号 })
      if (结果.isLogin === true) return

      // 尝试本地免密码登录
      let 本地登录结果 = await API管理器.请求postJson('/api/project/local-login', {}, { 信号: this.渲染信号 })
      if (本地登录结果.status === 'success') {
        await API管理器.设置token(本地登录结果.data.token)
        return
      }

      // 将当前页面路径作为 URL 参数传递给登录页
      this.跳转登录页()
    } finally {
      完成回调()
    }
  }

  private 跳转登录页(): void {
    // 隐藏校验页保留当前入口, 登录跳转会销毁已经完成自检且等待关闭的 Worker.
    if (
      window.parent !== window &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker.controller !== null &&
      读取校验日志id() !== undefined
    )
      return
    let 当前路径 = encodeURIComponent(window.location.pathname + window.location.search)
    window.location.assign(`./login.html?redirect=${当前路径}`)
  }
}
