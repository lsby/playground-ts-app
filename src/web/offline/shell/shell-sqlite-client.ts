import { z } from 'zod'
import { 外壳SQLite响应, 外壳SQLite响应模式, 结果集模式 } from './shell-sqlite-protocol'

// 恢复页使用外壳 SQLite Worker 的客户端. Worker 在第一次使用时创建, 用完调用 关闭 终止

export class 外壳SQLite错误 extends Error {
  public constructor(
    message: string,
    public readonly 空间不足: boolean,
  ) {
    super(message)
  }
}

type 请求内容 =
  | { op: '导出'; fileName: string }
  | { op: '导入'; fileName: string; bytes: Uint8Array<ArrayBuffer> }
  | { op: '摘要'; fileName: string }
  | { op: '复制'; fileName: string; targetFileName: string }
  | { op: '诊断'; fileName: string }
  | { op: '执行SQL'; fileName: string; sql: string; readonly: boolean; transaction: boolean; maxRows: number }
type 成功结果 = Extract<外壳SQLite响应, { ok: true }>['result']

export class 外壳SQLite客户端 {
  private Worker实例: Worker | undefined
  private 请求id = 0
  private 等待表 = new Map<number, { resolve: (响应: 外壳SQLite响应) => void; reject: (原因: unknown) => void }>()

  private 获得Worker(): Worker {
    if (this.Worker实例 !== undefined) return this.Worker实例
    let 实例 = new Worker(new URL('./shell-sqlite-worker.ts', import.meta.url), { type: 'module' })
    实例.onmessage = (事件: MessageEvent<unknown>): void => {
      let 响应 = 外壳SQLite响应模式.parse(事件.data)
      let 等待 = this.等待表.get(响应.id)
      if (等待 === undefined) return
      this.等待表.delete(响应.id)
      等待.resolve(响应)
    }
    实例.onerror = (事件): void => {
      let 原因 = new Error(`外壳 SQLite Worker 异常: ${事件.message}`)
      for (let 等待 of this.等待表.values()) 等待.reject(原因)
      this.等待表.clear()
      this.Worker实例 = undefined
    }
    this.Worker实例 = 实例
    return 实例
  }

  private async 发送(内容: 请求内容): Promise<成功结果> {
    let id = ++this.请求id
    let 响应 = await new Promise<外壳SQLite响应>((resolve, reject) => {
      this.等待表.set(id, { resolve, reject })
      this.获得Worker().postMessage({ id, ...内容 })
    })
    if (响应.ok === false) throw new 外壳SQLite错误(响应.error, 响应.quota)
    if (响应.result.op !== 内容.op) throw new Error(`外壳 SQLite Worker 返回了不匹配的结果: ${响应.result.op}`)
    return 响应.result
  }

  public async 导出(文件名: string): Promise<Uint8Array<ArrayBuffer>> {
    let 结果 = await this.发送({ op: '导出', fileName: 文件名 })
    if (结果.op !== '导出') throw new Error('外壳 SQLite Worker 返回了不匹配的结果')
    return 结果.bytes.slice()
  }

  public async 导入(文件名: string, 字节: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.发送({ op: '导入', fileName: 文件名, bytes: 字节 })
  }

  public async 读取摘要(
    文件名: string,
  ): Promise<{
    迁移名列表: string[]
    迁移列表: Array<{ name: string; checksum: string }>
    完整性问题: string | undefined
  }> {
    let 结果 = await this.发送({ op: '摘要', fileName: 文件名 })
    if (结果.op !== '摘要') throw new Error('外壳 SQLite Worker 返回了不匹配的结果')
    return {
      迁移名列表: 结果.migrations,
      迁移列表: 结果.migrationEntries,
      完整性问题: 结果.integrityProblem ?? undefined,
    }
  }

  /** 把源槽的数据库文件复制成新文件 (整个过程在 Worker 内, 字节不经过页面). 源库为空时不创建新库 */
  public async 复制(源文件名: string, 目标文件名: string): Promise<void> {
    await this.发送({ op: '复制', fileName: 源文件名, targetFileName: 目标文件名 })
  }

  public async 诊断(
    文件名: string,
  ): Promise<{
    表结构: Array<{ type: string; name: string; sql: string | null }>
    迁移记录: Array<Record<string, string | number | null>>
    完整性检查: string[]
  }> {
    let 结果 = await this.发送({ op: '诊断', fileName: 文件名 })
    if (结果.op !== '诊断') throw new Error('外壳 SQLite Worker 返回了不匹配的结果')
    return { 表结构: 结果.schema, 迁移记录: 结果.migrations, 完整性检查: 结果.integrityCheck }
  }

  /** 执行一段 SQL (可含多条语句), 返回结果集与变更行数. 只读模式下任何写入都会报错 */
  public async 执行SQL(
    文件名: string,
    SQL: string,
    选项: { 只读: boolean; 事务: boolean; 最大行数: number },
  ): Promise<{ 结果集: z.infer<typeof 结果集模式>[]; 变更行数: number }> {
    let 结果 = await this.发送({
      op: '执行SQL',
      fileName: 文件名,
      sql: SQL,
      readonly: 选项.只读,
      transaction: 选项.事务,
      maxRows: 选项.最大行数,
    })
    if (结果.op !== '执行SQL') throw new Error('外壳 SQLite Worker 返回了不匹配的结果')
    return { 结果集: 结果.resultSets, 变更行数: 结果.changes }
  }

  public 关闭(): void {
    this.Worker实例?.terminate()
    this.Worker实例 = undefined
    for (let 等待 of this.等待表.values()) 等待.reject(new Error('外壳 SQLite Worker 已关闭'))
    this.等待表.clear()
  }
}
