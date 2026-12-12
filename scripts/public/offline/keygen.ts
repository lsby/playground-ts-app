import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { 加密环境文本, 解密环境文本, 读取环境文件明文 } from '../../setup/env-crypto-core.mjs'
import { 报告网站发布错误, 网站发布错误, 网站项目根目录 } from '../web-config'
import { 生成签名密钥对, 由私钥推导公钥 } from './signing'

let 环境文件 = path.join(网站项目根目录, '.env/.env.publish.web')

let 现有配置模式 = z
  .object({
    CONFIG_ENCRYPTION: z.literal('false'),
    PWA_SIGNING_PRIVATE_KEY: z.string(),
    PWA_SIGNING_PUBLIC_KEYS: z.string(),
  })
  .passthrough()

function 校验参数(参数列表: string[]): { 轮换: boolean } {
  let 参数 = 参数列表.filter((值): boolean => 值 !== '--')
  if (参数.some((值): boolean => 值 !== '--rotate')) throw new 网站发布错误('仅支持 --rotate')
  return { 轮换: 参数.includes('--rotate') }
}

function 替换字段(明文: string, 名称: string, 值: string): string {
  let 匹配 = new RegExp(`^(\\s*${名称}\\s*=\\s*)(.*)$`, 'mu')
  if (匹配.test(明文) === false) throw new 网站发布错误(`${环境文件} 缺少字段 ${名称}`)
  return 明文.replace(匹配, (_整行, 前缀: string): string => `${前缀}"${值}"`)
}

function 生成密钥(): void {
  let 参数 = 校验参数(process.argv.slice(2))
  let 原始内容 = fs.readFileSync(环境文件, 'utf8')
  // 首部开关是 true 才表示已逐项加密
  if (/^CONFIG_ENCRYPTION\s*=\s*true\s*$/mu.test(原始内容) === false)
    throw new 网站发布错误('签名私钥必须加密保存。请先运行: npm run task -- env:enable-encryption')

  let 明文 = 读取环境文件明文(网站项目根目录, 环境文件)
  let 现有 = 现有配置模式.parse(dotenv.parse(明文))
  let 已有私钥 = 现有.PWA_SIGNING_PRIVATE_KEY !== ''
  if (已有私钥 === true && 参数.轮换 === false)
    throw new 网站发布错误('已存在签名私钥, 拒绝覆盖。需要换密钥请加 --rotate (旧公钥会保留在公钥列表中)')
  if (已有私钥 === false && 参数.轮换 === true) throw new 网站发布错误('尚无签名私钥, 不需要 --rotate')

  let 新密钥 = 生成签名密钥对()
  let 公钥列表 = 现有.PWA_SIGNING_PUBLIC_KEYS.split(',')
    .map((项): string => 项.trim())
    .filter((项): boolean => 项 !== '')
  if (已有私钥 === true) {
    // 轮换时旧私钥对应的公钥必须仍在列表里, 否则已安装的用户无法验证过渡期的版本
    let 旧公钥 = 由私钥推导公钥(现有.PWA_SIGNING_PRIVATE_KEY)
    if (公钥列表.includes(旧公钥) === false) 公钥列表.push(旧公钥)
  }
  公钥列表.push(新密钥.公钥)

  let 新明文 = 替换字段(
    替换字段(明文, 'PWA_SIGNING_PRIVATE_KEY', 新密钥.私钥),
    'PWA_SIGNING_PUBLIC_KEYS',
    公钥列表.join(','),
  )
  let 加密内容 = 加密环境文本({
    项目根目录: 网站项目根目录,
    文件路径: 环境文件,
    明文内容: 新明文,
    现有加密内容: 原始内容,
  })
  let 验证明文 = 解密环境文本({ 项目根目录: 网站项目根目录, 文件路径: 环境文件, 加密内容 })
  let 验证配置 = 现有配置模式.parse(dotenv.parse(验证明文))
  if (验证配置.PWA_SIGNING_PRIVATE_KEY !== 新密钥.私钥 || 验证配置.PWA_SIGNING_PUBLIC_KEYS !== 公钥列表.join(','))
    throw new 网站发布错误('环境文件加密往返校验失败, 未写入')
  let 临时路径 = `${环境文件}.${process.pid.toString()}.tmp`
  fs.writeFileSync(临时路径, 加密内容, 'utf8')
  fs.renameSync(临时路径, 环境文件)
  console.log(`已写入签名密钥 (私钥已加密保存, 不会显示). 公钥列表共 ${String(公钥列表.length)} 项:`)
  for (let 公钥 of 公钥列表) console.log(`  ${公钥}`)
  console.log('请离线备份 .project-config.key: 丢失它等于丢失签名私钥。')
}

try {
  生成密钥()
} catch (错误: unknown) {
  报告网站发布错误(错误)
}
