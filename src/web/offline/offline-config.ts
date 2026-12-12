import { z } from 'zod'

// 外壳构建时注入的配置. 缺失或为空时立即报错 (Fail-Fast)

export function 读取签名公钥列表(): string[] {
  let 原始 = z
    .string({ message: '缺少构建注入的 OFFLINE_SIGNING_PUBLIC_KEYS' })
    .min(1, 'OFFLINE_SIGNING_PUBLIC_KEYS 不能为空')
    .parse(process.env['OFFLINE_SIGNING_PUBLIC_KEYS'])
  let 列表 = 原始
    .split(',')
    .map((项) => 项.trim())
    .filter((项) => 项 !== '')
  return z.array(z.string().min(1)).min(1, 'OFFLINE_SIGNING_PUBLIC_KEYS 不含任何公钥').parse(列表)
}

export function 读取初始数据库文件名(): string {
  return z
    .string({ message: '缺少构建注入的 OFFLINE_INITIAL_DB_FILE' })
    .min(1, 'OFFLINE_INITIAL_DB_FILE 不能为空')
    .parse(process.env['OFFLINE_INITIAL_DB_FILE'])
}
