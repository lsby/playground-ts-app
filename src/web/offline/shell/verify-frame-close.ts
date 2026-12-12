import { 校验生命周期消息模式, 校验生命周期频道名, 等待校验资源释放 } from '../offline-verify-lifecycle'

let 校验关闭超时毫秒 = 5000

/** 先请求校验 Worker 关闭数据库, 再销毁页面并确认所有校验资源锁已经释放. */
export async function 关闭校验框架(框架: HTMLIFrameElement, 日志id: string): Promise<void> {
  let 频道 = new BroadcastChannel(校验生命周期频道名(日志id))
  let 失败们: unknown[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      let 定时器 = setTimeout(
        () => reject(new Error('等待校验数据库关闭确认超时, 已保持原版本并保留升级记录')),
        校验关闭超时毫秒,
      )
      频道.onmessage = (事件: MessageEvent<unknown>): void => {
        try {
          let 消息 = 校验生命周期消息模式.parse(事件.data)
          if (消息.journalId !== 日志id) return
          switch (消息.type) {
            case '关闭校验':
              return
            case '校验已关闭':
              clearTimeout(定时器)
              resolve()
              return
            case '校验关闭失败':
              clearTimeout(定时器)
              reject(new Error(`关闭校验数据库失败: ${消息.message}`))
              return
          }
        } catch (错误) {
          clearTimeout(定时器)
          reject(错误)
        }
      }
      try {
        频道.postMessage(校验生命周期消息模式.parse({ type: '关闭校验', journalId: 日志id }))
      } catch (错误) {
        clearTimeout(定时器)
        reject(错误)
      }
    })
  } catch (错误) {
    失败们.push(错误)
  } finally {
    频道.close()
    框架.remove()
  }
  try {
    await 等待校验资源释放(日志id, 校验关闭超时毫秒)
  } catch (错误) {
    失败们.push(错误)
  }
  if (失败们.length > 0) throw new AggregateError(失败们, '校验资源关闭未确认, 已保持原版本并保留升级记录')
}
