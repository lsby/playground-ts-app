import { existsSync, rmSync } from 'fs'
import { 停止当前项目开发进程 } from './stop-dev-processes'

function 休眠(毫秒: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 毫秒)
  })
}

async function 删除目录(路径: string): Promise<void> {
  let 最大尝试次数 = 3
  for (let 第几次 = 1; 第几次 <= 最大尝试次数; 第几次++) {
    try {
      rmSync(路径, { recursive: true, force: true })
      return
    } catch (错误: unknown) {
      if (第几次 === 最大尝试次数) throw 错误
      await 休眠(300)
    }
  }
}

async function 清理全部(): Promise<void> {
  await 停止当前项目开发进程()
  let 路径组 = ['dist', '.parcel-cache']
  for (let 路径 of 路径组) {
    if (existsSync(路径)) {
      try {
        await 删除目录(路径)
        console.log('已清理:', 路径)
      } catch (错误) {
        console.error('清理失败:', 错误)
        process.exit(1)
      }
    } else {
      console.log('目录不存在: %o, 无需清理', 路径)
    }
  }
}

void 清理全部()
