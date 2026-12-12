/// <reference lib="webworker" />

import { z } from 'zod'
import { 纯前端数据库锁名 } from '../offline-protocol'
import {
  复制数据库,
  导入数据库文件,
  导出数据库文件,
  执行SQL脚本,
  是空间不足,
  读取槽摘要,
  读取槽诊断,
} from '../sqlite-slot-ops'
import { 外壳SQLite响应, 外壳SQLite成功结果模式, 外壳SQLite请求, 外壳SQLite请求模式 } from './shell-sqlite-protocol'

// 恢复页自带的 SQLite Worker. 不依赖任何业务版本的代码, 业务版本坏了也能导出和导入数据库槽.
// 每次操作都持有和业务一致的数据库锁, 与业务页面的本地接口调用互斥

declare let self: DedicatedWorkerGlobalScope

type 成功结果 = z.infer<typeof 外壳SQLite成功结果模式>

async function 执行(请求: 外壳SQLite请求): Promise<成功结果> {
  switch (请求.op) {
    case '导出':
      return { op: '导出', bytes: await 导出数据库文件(请求.fileName) }
    case '导入': {
      // slice 得到独立的 ArrayBuffer 副本, 满足按页切块的要求
      await 导入数据库文件(请求.fileName, 请求.bytes.slice())
      return { op: '导入' }
    }
    case '摘要': {
      let 摘要 = await 读取槽摘要(请求.fileName)
      return {
        op: '摘要',
        migrations: 摘要.迁移名列表,
        migrationEntries: 摘要.迁移列表,
        integrityProblem: 摘要.完整性问题 ?? null,
      }
    }
    case '复制':
      await 复制数据库(请求.fileName, 请求.targetFileName)
      return { op: '复制' }
    case '诊断': {
      let 诊断 = await 读取槽诊断(请求.fileName)
      return { op: '诊断', ...诊断 }
    }
    case '执行SQL': {
      let 结果 = await 执行SQL脚本(请求.fileName, 请求.sql, {
        只读: 请求.readonly,
        事务: 请求.transaction,
        最大行数: 请求.maxRows,
      })
      return { op: '执行SQL', resultSets: 结果.结果集, changes: 结果.变更行数 }
    }
  }
}

async function 处理(请求: 外壳SQLite请求): Promise<外壳SQLite响应> {
  try {
    // 锁回调的返回值经 Web Locks 类型擦除为 any, 用契约重新校验
    let 结果 = 外壳SQLite成功结果模式.parse(
      await navigator.locks.request(纯前端数据库锁名, { mode: 'exclusive' }, (): Promise<成功结果> => 执行(请求)),
    )
    return { id: 请求.id, ok: true, result: 结果 }
  } catch (错误) {
    return {
      id: 请求.id,
      ok: false,
      error: 错误 instanceof Error ? 错误.message : String(错误),
      quota: 是空间不足(错误),
    }
  }
}

self.addEventListener('message', (事件: MessageEvent<unknown>) => {
  let 请求 = 外壳SQLite请求模式.parse(事件.data)
  void 处理(请求).then((响应): void => {
    self.postMessage(响应, 响应.ok === true && 响应.result.op === '导出' ? [响应.result.bytes.buffer] : [])
  })
})
