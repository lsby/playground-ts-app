import { 项目标识 } from '../../../app/meta-info'
import { 字节转base64, 诊断包, 诊断包模式 } from '../../../model/offline-version/offline-maintenance'
import { 核对版本缓存 } from '../offline-cache-check'
import { 读取槽数据库大小 } from '../offline-slot-file'
import { 日志保留条数, 离线存储 } from '../offline-store'
import { 外壳SQLite客户端 } from './shell-sqlite-client'

// 诊断包: 在恢复页生成, 不依赖业务版本. 内容见设计稿第 10 节. 数据库内容默认不带, 由调用方按用户勾选决定

export type 诊断选项 = { 附带数据库: boolean }

async function 读取启动器状态(): Promise<string> {
  if ('serviceWorker' in navigator === false) return '浏览器不支持 Service Worker'
  let 注册 = await navigator.serviceWorker.getRegistration()
  if (注册 === undefined) return '没有注册启动器'
  let 控制 = navigator.serviceWorker.controller === null ? '当前页面未被控制' : '当前页面被启动器控制'
  return `${控制}; active=${注册.active?.state ?? '无'}; waiting=${注册.waiting?.state ?? '无'}; installing=${注册.installing?.state ?? '无'}`
}

async function 读取环境(存储: 离线存储): Promise<诊断包['environment']> {
  let 估算 = await navigator.storage.estimate()
  return {
    userAgent: navigator.userAgent,
    storageUsage: 估算.usage ?? null,
    storageQuota: 估算.quota ?? null,
    persisted: await navigator.storage.persisted(),
    launcherProtocol: (await 存储.读启动器协议版本()) ?? null,
    launcherState: await 读取启动器状态(),
  }
}

type 数据库部分 = Pick<诊断包, 'database' | 'databaseError' | 'databaseFile'>

async function 读取数据库部分(存储: 离线存储, 附带数据库: boolean): Promise<数据库部分> {
  let 指针 = await 存储.读当前指针()
  if (指针 === undefined) return { database: null, databaseError: '尚未安装任何版本', databaseFile: null }
  let 槽 = await 存储.读数据库槽(指针.slotId)
  if (槽 === undefined)
    return { database: null, databaseError: `当前指针指向的数据库槽不存在: ${指针.slotId}`, databaseFile: null }
  let 客户端 = new 外壳SQLite客户端()
  try {
    if ((await 读取槽数据库大小(槽.fileName)) === 0)
      return { database: null, databaseError: '当前数据库槽的文件是空的 (还没有写入过任何数据)', databaseFile: null }
    let 结果: 数据库部分
    try {
      let 诊断 = await 客户端.诊断(槽.fileName)
      结果 = {
        database: { schema: 诊断.表结构, migrations: 诊断.迁移记录, integrityCheck: 诊断.完整性检查 },
        databaseError: null,
        databaseFile: null,
      }
    } catch (错误) {
      return { database: null, databaseError: 错误 instanceof Error ? 错误.message : String(错误), databaseFile: null }
    }
    if (附带数据库 === true) {
      let 字节 = await 客户端.导出(槽.fileName)
      结果.databaseFile = { slotId: 槽.id, fileName: 槽.fileName, data: 字节转base64(字节) }
    }
    return 结果
  } finally {
    客户端.关闭()
  }
}

export async function 生成诊断包(选项: 诊断选项, 作用域: string): Promise<{ 文本: string; 诊断: 诊断包 }> {
  let 存储 = new 离线存储(项目标识)
  try {
    let [指针, 登记列表, 槽列表, 升级日志, 运行日志, 维护日志, 环境] = await Promise.all([
      存储.读当前指针(),
      存储.读全部版本登记(),
      存储.读全部数据库槽(),
      存储.读升级日志(),
      存储.读最近运行日志(日志保留条数),
      存储.读最近维护日志(日志保留条数),
      读取环境(存储),
    ])
    let 版本列表: 诊断包['versions'] = []
    for (let 登记 of 登记列表) {
      let 核对 = await 核对版本缓存(作用域, 登记)
      版本列表.push({ registration: 登记, cache: 核对.结果, cacheProblems: 核对.问题 })
    }
    let 数据库部分 = await 读取数据库部分(存储, 选项.附带数据库)
    // 读出来是最新在前, 诊断包里按时间正序排列
    let 诊断 = 诊断包模式.parse({
      schemaVersion: 1,
      generatedAt: Date.now(),
      project: 项目标识,
      environment: 环境,
      currentPointer: 指针 ?? null,
      versions: 版本列表,
      slots: 槽列表,
      upgradeJournal: 升级日志 ?? null,
      ...数据库部分,
      runtimeLogs: 运行日志.reverse(),
      maintenanceLogs: 维护日志.reverse(),
    })
    return { 文本: `${JSON.stringify(诊断, null, 2)}\n`, 诊断 }
  } finally {
    存储.关闭()
  }
}

export function 诊断包文件名(): string {
  let 时间 = new Date().toISOString().replaceAll(/[-:]/gu, '').replace('T', '-').slice(0, 15)
  return `${项目标识}-diagnostics-${时间}.json`
}
