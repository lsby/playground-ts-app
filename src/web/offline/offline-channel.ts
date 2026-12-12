import { 启动器响应, 启动器响应模式, 启动器请求, 启动器请求模式 } from './offline-protocol'

/** 向启动器发送一次请求并等待响应. 超时毫秒为 undefined 时不超时 (用于安装等长任务) */
export function 请求启动器(目标: ServiceWorker, 请求: 启动器请求, 超时毫秒: number | undefined): Promise<启动器响应> {
  let 已校验请求 = 启动器请求模式.parse(请求)
  return new Promise((resolve, reject) => {
    let 通道 = new MessageChannel()
    let 定时器: ReturnType<typeof setTimeout> | undefined
    if (超时毫秒 !== undefined) {
      定时器 = setTimeout(() => {
        通道.port1.close()
        reject(new Error(`启动器 ${超时毫秒} 毫秒内未响应: ${请求.type}`))
      }, 超时毫秒)
    }
    通道.port1.onmessage = (事件: MessageEvent<unknown>): void => {
      clearTimeout(定时器)
      通道.port1.close()
      try {
        resolve(启动器响应模式.parse(事件.data))
      } catch (错误) {
        reject(错误)
      }
    }
    目标.postMessage(已校验请求, [通道.port2])
  })
}
