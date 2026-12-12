import { z } from 'zod'

// 数据库槽的底层文件. @subframe7536/sqlite-wasm 的 IndexedDB 存储把每个数据库文件放进一个独立的
// IndexedDB 数据库, 库名就是文件名 (不以 .db 结尾时补上 .db), 库内有 metadata 与 blocks 两个仓库

let 删除等待毫秒 = 10000

export function 槽数据库名(文件名: string): string {
  return 文件名.endsWith('.db') === true ? 文件名 : `${文件名}.db`
}

/** 删除槽对应的 IndexedDB 数据库. 数据库不存在时视为成功; 有连接未关闭时等待, 超时报错 */
export function 删除槽数据库(文件名: string): Promise<void> {
  let 库名 = 槽数据库名(文件名)
  return new Promise((resolve, reject) => {
    let 定时器 = setTimeout(() => reject(new Error(`删除数据库超时, 可能仍有页面连接着它: ${库名}`)), 删除等待毫秒)
    let 请求 = indexedDB.deleteDatabase(库名)
    请求.onsuccess = (): void => {
      clearTimeout(定时器)
      resolve()
    }
    请求.onerror = (): void => {
      clearTimeout(定时器)
      reject(请求.error ?? new Error(`删除数据库失败: ${库名}`))
    }
  })
}

let 元数据模式 = z.array(z.object({ fileSize: z.number().nonnegative() }).passthrough())

/** 估算槽的数据库文件大小 (字节). 数据库不存在返回 0, 且不会因此创建出空库 */
export async function 读取槽数据库大小(文件名: string): Promise<number> {
  let 库名 = 槽数据库名(文件名)
  let 已存在 = (await indexedDB.databases()).some((库) => 库.name === 库名)
  if (已存在 === false) return 0
  let 库 = await new Promise<IDBDatabase>((resolve, reject) => {
    let 请求 = indexedDB.open(库名)
    请求.onsuccess = (): void => resolve(请求.result)
    请求.onerror = (): void => reject(请求.error ?? new Error(`无法打开数据库: ${库名}`))
  })
  try {
    if (库.objectStoreNames.contains('metadata') === false) return 0
    let 全部: unknown = await new Promise((resolve, reject) => {
      let 请求 = 库.transaction('metadata', 'readonly').objectStore('metadata').getAll()
      请求.onsuccess = (): void => resolve(请求.result)
      请求.onerror = (): void => reject(请求.error ?? new Error(`读取数据库元数据失败: ${库名}`))
    })
    return 元数据模式.parse(全部).reduce((和, 项): number => 和 + 项.fileSize, 0)
  } finally {
    库.close()
  }
}
