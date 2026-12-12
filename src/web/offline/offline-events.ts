import { 升级失败类型, 升级阶段, 版本号 } from '../../model/offline-version/offline-version'

// 离线管理器对业务页面派发的事件. 简单的类型化监听, 不依赖组件基类

export type 离线事件表 = {
  // 升级提交后, 所有页面都会被要求刷新. 框架随后自行刷新页面, 业务无需处理, 只用于提示
  版本已切换: { 版本: 版本号 }
  升级阶段变化: { 阶段: 升级阶段; 目标版本: 版本号 }
  // 升级失败或超时取消, 页面已恢复正常使用
  升级已取消: { 类型: 升级失败类型 | undefined; 说明: string }
}

let 监听表: { [K in keyof 离线事件表]: Set<(详情: 离线事件表[K]) => void> } = {
  版本已切换: new Set(),
  升级阶段变化: new Set(),
  升级已取消: new Set(),
}

/** 监听事件, 返回取消监听的函数 */
export function 监听离线事件<K extends keyof 离线事件表>(事件名: K, 处理: (详情: 离线事件表[K]) => void): () => void {
  监听表[事件名].add(处理)
  return (): void => {
    监听表[事件名].delete(处理)
  }
}

export function 派发离线事件<K extends keyof 离线事件表>(事件名: K, 详情: 离线事件表[K]): void {
  for (let 处理 of Array.from(监听表[事件名])) {
    try {
      处理(详情)
    } catch (错误) {
      console.error(`离线事件监听器抛出异常: ${事件名}`, 错误)
    }
  }
}
