import { WaSqliteWorkerDialect } from 'kysely-wasqlite-worker'
import { 项目标识 } from '../../app/meta-info'
import { 校验查询参数名 } from '../offline/offline-protocol'

/**
 * SQLite runs in a dedicated Worker and persists its database through IndexedDB.
 *
 * IndexedDB is used deliberately for broader browser compatibility. This path
 * does not depend on OPFS FileSystemSyncAccessHandle or SharedArrayBuffer.
 */
/**
 * 浏览器 SQLite 适配器通过独立工作线程访问 IndexedDB 中的数据库。
 * 它保管工作线程，并让驱动回收与显式回收共用同一次终止操作。
 */
class 浏览器SQLite数据库适配器 extends WaSqliteWorkerDialect {
  private readonly 工作线程: Worker
  private 是否已关闭 = false

  public constructor(fileName: string) {
    let 工作线程 = new Worker(new URL('../pure-frontend/local-sqlite-worker.ts', import.meta.url), {
      type: 'module',
      name: 数据库校验日志id === undefined ? '' : `${校验查询参数名}:${数据库校验日志id}`,
    })
    super({ fileName, preferOPFS: false, worker: 工作线程 })
    this.工作线程 = 工作线程
    let 原始终止 = 工作线程.terminate.bind(工作线程)
    工作线程.terminate = (): void => {
      if (this.是否已关闭 === true) return
      原始终止()
      this.是否已关闭 = true
    }
  }

  public 关闭(): void {
    this.工作线程.terminate()
  }
}

export let 创建浏览器sqlite数据库适配器 = (fileName: string): 浏览器SQLite数据库适配器 =>
  new 浏览器SQLite数据库适配器(fileName)

// 离线版本框架按当前指针选定数据库槽后, 用槽的文件名覆盖默认文件名 (原样使用, 不再加项目标识前缀)
let 数据库文件名覆盖: string | undefined
let 数据库校验日志id: string | undefined

export function 设置数据库校验日志id(日志id: string): void {
  if (日志id === '') throw new Error('数据库校验日志 id 不能为空字符串')
  数据库校验日志id = 日志id
}

export function 设置数据库文件名覆盖(文件名: string | undefined): void {
  if (文件名 === '') throw new Error('数据库文件名覆盖不能为空字符串')
  数据库文件名覆盖 = 文件名
}

export function 创建sqlite数据库适配器(path: string): 浏览器SQLite数据库适配器 {
  if (数据库文件名覆盖 !== undefined) return 创建浏览器sqlite数据库适配器(数据库文件名覆盖)
  let 文件名 = path.split(/[/\\]/).pop()
  if (文件名 === undefined || 文件名 === '') throw new Error('无法从数据库路径获得文件名')
  return 创建浏览器sqlite数据库适配器(`${项目标识}-${文件名}`)
}
