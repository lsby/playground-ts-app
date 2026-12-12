import { 项目标识 } from '../../app/meta-info'
import { 缓存核对结果 } from '../../model/offline-version/offline-maintenance'
import { 版本登记, 版本目录, 版本缓存名 } from '../../model/offline-version/offline-version'
import { 计算sha256 } from './offline-crypto'

// 逐个文件核对版本缓存和登记清单是否一致 (大小和 sha256). 诊断包与维护台共用

export type 文件核对状态 = '一致' | '缺失' | '不一致'
export type 文件核对 = { path: string; 期望大小: number; 状态: 文件核对状态; 说明: string }
export type 缓存核对 = {
  结果: 缓存核对结果
  问题: string[]
  文件: 文件核对[]
  // 缓存里有但清单没有的地址
  多余文件: string[]
}

let 问题条数上限 = 50

export function 版本缓存地址(作用域: string, 版本: string, 路径: string): string {
  return new URL(路径, `${作用域}${版本目录(版本)}`).href
}

export async function 核对版本缓存(作用域: string, 登记: 版本登记): Promise<缓存核对> {
  let 缓存名 = 版本缓存名(项目标识, 登记.version)
  let 文件列表 = 登记.manifest.files
  if ((await caches.has(缓存名)) === false)
    return {
      结果: '缺失',
      问题: [`版本缓存 ${缓存名} 不存在`],
      文件: 文件列表.map((文件): 文件核对 => ({
        path: 文件.path,
        期望大小: 文件.size,
        状态: '缺失',
        说明: '缓存不存在',
      })),
      多余文件: [],
    }
  let 缓存 = await caches.open(缓存名)
  let 核对列表: 文件核对[] = []
  for (let 文件 of 文件列表) {
    let 命中 = await 缓存.match(版本缓存地址(作用域, 登记.version, 文件.path))
    if (命中 === undefined) {
      核对列表.push({ path: 文件.path, 期望大小: 文件.size, 状态: '缺失', 说明: '缓存中没有这个文件' })
      continue
    }
    let 内容 = await 命中.arrayBuffer()
    if (内容.byteLength !== 文件.size) {
      核对列表.push({
        path: 文件.path,
        期望大小: 文件.size,
        状态: '不一致',
        说明: `大小不符 (清单 ${文件.size}, 实际 ${内容.byteLength})`,
      })
      continue
    }
    let 摘要 = await 计算sha256(内容)
    核对列表.push(
      摘要 === 文件.sha256
        ? { path: 文件.path, 期望大小: 文件.size, 状态: '一致', 说明: '' }
        : { path: 文件.path, 期望大小: 文件.size, 状态: '不一致', 说明: 'sha256 不符' },
    )
  }
  let 期望地址 = new Set(文件列表.map((文件) => 版本缓存地址(作用域, 登记.version, 文件.path)))
  let 多余文件 = (await 缓存.keys()).map((请求) => 请求.url).filter((地址) => 期望地址.has(地址) === false)
  let 问题 = 核对列表.filter((项) => 项.状态 !== '一致').map((项) => `${项.path}: ${项.说明}`)
  let 结果: 缓存核对结果 = 核对列表.some((项) => 项.状态 === '缺失')
    ? '缺失'
    : 核对列表.some((项) => 项.状态 === '不一致')
      ? '不一致'
      : '一致'
  let 展示问题 = 问题.slice(0, 问题条数上限)
  if (问题.length > 问题条数上限) 展示问题.push(`另有 ${问题.length - 问题条数上限} 个文件有问题`)
  for (let 地址 of 多余文件.slice(0, 10)) 展示问题.push(`缓存里有清单之外的文件: ${地址}`)
  return { 结果, 问题: 展示问题, 文件: 核对列表, 多余文件 }
}
