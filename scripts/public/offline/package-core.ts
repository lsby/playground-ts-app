import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { 安装包扩展名, 构造安装包 } from '../../../src/model/offline-version/offline-maintenance'
import {
  清单文件名,
  清单签名文件名,
  版本清单模式,
  版本目录,
  type 版本号,
  type 版本清单,
} from '../../../src/model/offline-version/offline-version'
import { 网站发布错误, 网站项目根目录 } from '../web-config'
import { 验签 } from './signing'

export let 安装包存档目录 = path.join(网站项目根目录, 'dist/offline-packages')

function 列出版本文件(版本目录路径: string, 子目录 = ''): string[] {
  let 结果: string[] = []
  for (let 项 of fs.readdirSync(path.join(版本目录路径, 子目录), { withFileTypes: true })) {
    let 相对 = 子目录 === '' ? 项.name : `${子目录}/${项.name}`
    if (项.isSymbolicLink() === true || 项.name.startsWith('.') === true)
      throw new 网站发布错误('版本目录禁止包含符号链接或隐藏文件')
    if (项.isDirectory() === true) 结果.push(...列出版本文件(版本目录路径, 相对))
    else if (项.isFile() === true) 结果.push(相对)
    else throw new 网站发布错误('版本目录包含非普通文件')
  }
  return 结果.sort()
}

// 与浏览器端在线安装一致: 验清单签名, 清单格式, 文件集合恰好一致, 逐文件大小与 sha256
export function 校验版本目录(版本目录路径: string, 公钥列表: string[]): 版本清单 {
  let 清单内容 = fs.readFileSync(path.join(版本目录路径, 清单文件名))
  if (验签(公钥列表, 清单内容, fs.readFileSync(path.join(版本目录路径, 清单签名文件名), 'utf8')) === false)
    throw new 网站发布错误('版本清单验签失败')
  let 清单 = 版本清单模式.parse(JSON.parse(清单内容.toString('utf8')))
  let 实际文件 = 列出版本文件(版本目录路径).filter((相对): boolean => 相对 !== 清单文件名 && 相对 !== 清单签名文件名)
  if (JSON.stringify(实际文件) !== JSON.stringify(清单.files.map((文件): string => 文件.path).sort()))
    throw new 网站发布错误('版本目录的文件与清单不一致')
  for (let 文件 of 清单.files) {
    let 内容 = fs.readFileSync(path.join(版本目录路径, 文件.path))
    if (内容.length !== 文件.size || crypto.createHash('sha256').update(内容).digest('hex') !== 文件.sha256)
      throw new 网站发布错误(`文件与清单不符: ${文件.path}`)
  }
  return 清单
}

// 校验通过后把版本目录打成离线安装包字节. 文件顺序: manifest.json, manifest.sig, 其余按路径排序
export function 打包版本目录(版本目录路径: string, 项目: string, 公钥列表: string[]): { 版本: 版本号; 字节: Buffer } {
  let 清单 = 校验版本目录(版本目录路径, 公钥列表)
  let 路径列表 = [清单文件名, 清单签名文件名, ...清单.files.map((文件): string => 文件.path).sort()]
  let 字节 = 构造安装包(
    项目,
    清单.version,
    路径列表.map((相对): { path: string; 内容: Uint8Array } => ({
      path: 相对,
      内容: fs.readFileSync(path.join(版本目录路径, 相对)),
    })),
  )
  return { 版本: 清单.version, 字节: Buffer.from(字节) }
}

export function 写入安装包文件(目标文件: string, 字节: Buffer): void {
  fs.mkdirSync(path.dirname(目标文件), { recursive: true })
  let 临时文件 = `${目标文件}.${process.pid.toString()}.tmp`
  fs.writeFileSync(临时文件, 字节)
  fs.renameSync(临时文件, 目标文件)
}

// 存档位置不在网站产物目录内, 不会被上传. 同一版本在不同平台的公共路径不同, 文件内容也不同, 因此按平台分开
export function 存档文件路径(版本: 版本号, 平台: string): string {
  return path.join(安装包存档目录, `${版本}-${平台}${安装包扩展名}`)
}

export function 存档离线安装包(产物目录: string, 版本: 版本号, 项目: string, 平台: string, 公钥列表: string[]): string {
  let { 字节 } = 打包版本目录(path.join(产物目录, 版本目录(版本)), 项目, 公钥列表)
  let 目标 = 存档文件路径(版本, 平台)
  写入安装包文件(目标, 字节)
  return 目标
}
