import { z } from 'zod'
import { 项目标识 } from '../../app/meta-info'
import { 获得环境变量 } from '../../global/env/env'
import {
  启动器协议版本,
  检查可升级,
  比较版本号,
  版本号,
  版本号模式,
  版本清单,
} from '../../model/offline-version/offline-version'
import type { 版本与槽列表 } from './offline-manage'
import type { 离线存储 } from './offline-store'

let 开发模拟存储键 = `${项目标识}-offline-dev-mock`
let 模拟文件sha256 = '0'.repeat(64)

export let 开发模拟配置模式 = z
  .object({
    enabled: z.boolean(),
    currentVersion: 版本号模式,
    remoteVersion: 版本号模式,
    installedVersions: z.array(版本号模式).min(1),
  })
  .strict()

export type 开发模拟配置 = z.infer<typeof 开发模拟配置模式>

export function 是纯前端开发模式(): boolean {
  let 环境 = 获得环境变量()
  return 环境.NODE_ENV === 'development' && 环境.BUILD_TARGET === 'pure-frontend'
}

export function 读取开发模拟配置(): 开发模拟配置 | undefined {
  if (是纯前端开发模式() === false) return undefined
  try {
    let 原始 = window.localStorage.getItem(开发模拟存储键)
    if (原始 === null) return undefined
    let 解析 = 开发模拟配置模式.safeParse(JSON.parse(原始))
    if (解析.success === false) return undefined
    return 解析.data
  } catch {
    return undefined
  }
}

export function 是开发模拟已启用(): boolean {
  let 配置 = 读取开发模拟配置()
  return 配置 !== undefined && 配置.enabled === true
}

export function 保存开发模拟配置(配置: 开发模拟配置): void {
  if (是纯前端开发模式() === false) return
  let 已校验 = 开发模拟配置模式.parse(配置)
  window.localStorage.setItem(开发模拟存储键, JSON.stringify(已校验))
}

export function 清除开发模拟配置(): void {
  if (是纯前端开发模式() === false) return
  window.localStorage.removeItem(开发模拟存储键)
}

function 获取有效模拟配置(): 开发模拟配置 {
  let 配置 = 读取开发模拟配置()
  if (配置 === undefined || 配置.enabled === false) {
    throw new Error('开发模式离线模拟未启用')
  }
  return 配置
}

function 构造假清单(版本: 版本号): 版本清单 {
  return {
    schemaVersion: 1,
    version: 版本,
    minLauncherProtocol: 启动器协议版本,
    latestMigration: 'dev-mock-migration',
    gitCommit: '0'.repeat(40),
    entry: 'index.html',
    files: [{ path: 'index.html', sha256: 模拟文件sha256, size: 12 * 1024 * 1024 }],
  }
}

export function 模拟查询状态(): { 启用: true; 已安装: true; 当前版本: 版本号; 已登记版本: 版本号[] } {
  let 配置 = 获取有效模拟配置()
  return {
    启用: true,
    已安装: true,
    当前版本: 配置.currentVersion,
    已登记版本: [...配置.installedVersions].sort(比较版本号),
  }
}

export function 模拟检查更新():
  | { 有新版本: false; 最新版本: 版本号 }
  | { 有新版本: true; 最新版本: 版本号; 本地最高版本: 版本号 } {
  let 配置 = 获取有效模拟配置()
  let 已登记版本 = [...配置.installedVersions].sort(比较版本号)
  let 最高 = 已登记版本[已登记版本.length - 1]
  if (最高 !== undefined && 检查可升级(配置.remoteVersion, 配置.currentVersion, 已登记版本) === undefined) {
    return { 有新版本: true, 最新版本: 配置.remoteVersion, 本地最高版本: 最高 }
  }
  return { 有新版本: false, 最新版本: 配置.remoteVersion }
}

export function 模拟升级(): void {
  let 配置 = 获取有效模拟配置()
  let 检查结果 = 模拟检查更新()
  if (检查结果.有新版本 === false) throw new Error('没有可升级的新版本')
  let 已登记集合 = new Set(配置.installedVersions)
  已登记集合.add(检查结果.最新版本)
  保存开发模拟配置({ ...配置, currentVersion: 检查结果.最新版本, installedVersions: [...已登记集合].sort(比较版本号) })
  location.reload()
}

export function 模拟列出版本与槽(): 版本与槽列表 {
  let 配置 = 获取有效模拟配置()
  let 排序版本 = [...配置.installedVersions].sort(比较版本号)
  let 现在 = Date.now()
  let 当前槽id = `dev-mock-slot-${配置.currentVersion}`
  return {
    当前指针: { version: 配置.currentVersion, slotId: 当前槽id, switchedAt: 现在 },
    版本: 排序版本.map((版本) => ({
      登记: {
        version: 版本,
        cacheName: `${项目标识}-app-${版本}-devmock`,
        manifest: 构造假清单(版本),
        installedAt: 现在,
        verified: true,
      },
      大小: 12 * 1024 * 1024,
      是当前: 版本 === 配置.currentVersion,
      绑定槽id: [`dev-mock-slot-${版本}`],
    })),
    槽: 排序版本.map((版本) => ({
      槽: {
        id: `dev-mock-slot-${版本}`,
        version: 版本,
        fileName: `devmock-slot-${版本}.db`,
        createdAt: 现在,
        reason: 版本 === 配置.currentVersion ? '升级迁移结果' : '首次安装',
      },
      大小: 256 * 1024,
      是当前: 版本 === 配置.currentVersion,
      版本已登记: true,
    })),
  }
}

export function 模拟一键清理(): { 删除版本数: number; 删除槽数: number; 腾出字节: number } {
  let 配置 = 获取有效模拟配置()
  let 旧版本数 = 配置.installedVersions.filter((版本) => 版本 !== 配置.currentVersion).length
  保存开发模拟配置({ ...配置, installedVersions: [配置.currentVersion] })
  return { 删除版本数: 旧版本数, 删除槽数: 旧版本数, 腾出字节: 旧版本数 * (12 * 1024 * 1024 + 256 * 1024) }
}

export function 模拟查询存储占用(): { 已用字节: number; 配额字节: number; 已持久化: boolean } {
  let 配置 = 获取有效模拟配置()
  return {
    已用字节: 配置.installedVersions.length * (12 * 1024 * 1024 + 256 * 1024),
    配额字节: 1024 * 1024 * 1024,
    已持久化: true,
  }
}

export async function 模拟打开恢复页(存储: 离线存储, 作用域: string): Promise<void> {
  let { 打开开发恢复页预览 } = await import('./shell/recovery-view')
  打开开发恢复页预览(存储, 作用域, 模拟列出版本与槽())
}
