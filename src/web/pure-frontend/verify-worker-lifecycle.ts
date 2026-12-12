import {
  持有校验资源锁,
  校验生命周期消息,
  校验生命周期消息模式,
  校验生命周期频道名,
} from '../offline/offline-verify-lifecycle'

/** 校验关闭独立于请求处理, 停止接收新请求后等待在途请求及数据库正常关闭。 */
export class 校验Worker生命周期 {
  private readonly 处理中 = new Set<Promise<unknown>>()
  private 正在关闭 = false
  private 关闭任务: Promise<void> | undefined
  private 资源锁: Awaited<ReturnType<typeof 持有校验资源锁>> | undefined
  private 频道: BroadcastChannel | undefined

  public constructor(private readonly 关闭资源: () => Promise<void>) {}

  public async 启用(日志id: string): Promise<void> {
    let 频道 = new BroadcastChannel(校验生命周期频道名(日志id))
    this.频道 = 频道
    频道.onmessage = (事件: MessageEvent<unknown>): void => {
      let 消息 = 校验生命周期消息模式.parse(事件.data)
      if (消息.journalId !== 日志id) return
      switch (消息.type) {
        case '关闭校验':
          this.正在关闭 = true
          this.关闭任务 ??= this.执行关闭()
          void this.关闭任务.then(
            (): void => this.回复({ type: '校验已关闭', journalId: 日志id }),
            (错误: unknown): void =>
              this.回复({
                type: '校验关闭失败',
                journalId: 日志id,
                message: 错误 instanceof Error ? 错误.message : String(错误),
              }),
          )
          return
        case '校验已关闭':
        case '校验关闭失败':
          return
      }
    }
    this.资源锁 = await 持有校验资源锁(日志id)
    if (this.正在关闭 === true) throw new Error('升级校验正在关闭, 无法初始化数据库')
  }

  public async 处理<T>(任务: () => Promise<T>): Promise<T> {
    if (this.正在关闭 === true) throw new Error('升级校验已停止接收请求')
    let 执行 = 任务()
    this.处理中.add(执行)
    try {
      return await 执行
    } finally {
      this.处理中.delete(执行)
    }
  }

  private async 执行关闭(): Promise<void> {
    await Promise.allSettled(this.处理中)
    if (this.资源锁 === undefined) throw new Error('校验资源锁未成功取得, 无法确认关闭')
    await this.关闭资源()
    // 复制数据库也会在 API Worker 中创建 VFS 资源, 生命周期锁保持到线程终止.
  }

  private 回复(消息: 校验生命周期消息): void {
    // 保留频道到 Worker 退出, 让重复的关闭请求也能取得同一次关闭结果。
    this.频道?.postMessage(消息)
  }
}
