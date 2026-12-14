import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { 收集目录文件, 计算文件指纹 } from './content-fingerprint'

let 源码后缀 = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json'])
let 生成相关环境变量 = ['DEBUG', 'DB_PATH_PRISMA', 'NODE_ENV', 'BUILD_TARGET']
let 已知生成器模式 = z.enum([
  'meta',
  'local-schema',
  'web-page-entry',
  'local-api-list',
  'db-type',
  'api-list',
  'api-type',
])

function 读取生成环境变量摘要(): Record<string, string> {
  let 结果: Record<string, string> = {}
  for (let 键 of 生成相关环境变量) {
    let 值 = process.env[键]
    if (值 !== undefined) 结果[键] = 值
  }
  return 结果
}

function 收集全量源码输入(根目录: string): string[] {
  return [
    ...收集目录文件(path.join(根目录, 'src')).filter((文件): boolean => 源码后缀.has(path.extname(文件))),
    ...收集目录文件(path.join(根目录, 'scripts/gen')),
    ...收集目录文件(path.join(根目录, 'node_modules/@lsby/net-core')),
    ...fs
      .readdirSync(根目录)
      .filter((文件): boolean => /^tsconfig.*\.json$/u.test(文件))
      .map((文件): string => path.join(根目录, 文件)),
    ...['package.json', 'pnpm-lock.yaml', 'prisma/schema.prisma'].map((文件): string => path.join(根目录, 文件)),
  ]
}

function 按生成器收集输入文件(根目录: string, 名称: string): string[] {
  let 解析 = 已知生成器模式.safeParse(名称)
  if (解析.success === false) return 收集全量源码输入(根目录)
  switch (解析.data) {
    case 'meta':
      return [path.join(根目录, 'package.json'), path.join(根目录, 'scripts/gen/gen-meta-info.ts')]
    case 'local-schema':
      return [
        ...收集目录文件(path.join(根目录, 'prisma/migrations')).filter((文件): boolean => 文件.endsWith('.sql')),
        path.join(根目录, 'scripts/gen/gen-local-schema.ts'),
      ]
    case 'web-page-entry':
      return [
        ...收集目录文件(path.join(根目录, 'src/web/components')).filter((文件): boolean => 文件.endsWith('.ts')),
        ...收集目录文件(path.join(根目录, 'src/web/page')).filter((文件): boolean => 文件.endsWith('.html')),
        path.join(根目录, 'scripts/gen/gen-web-page-entry.ts'),
      ]
    case 'local-api-list':
      return [
        ...收集目录文件(path.join(根目录, 'src/interface')).filter((文件): boolean => 文件.endsWith('.ts')),
        path.join(根目录, 'scripts/gen/gen-local-api-list.ts'),
      ]
    case 'db-type':
      return [
        path.join(根目录, 'prisma/schema.prisma'),
        path.join(根目录, 'prisma.config.ts'),
        path.join(根目录, 'package.json'),
        path.join(根目录, 'pnpm-lock.yaml'),
      ]
    case 'api-list':
    case 'api-type':
      return 收集全量源码输入(根目录)
  }
}

/** 根据生成器名称计算最小完备输入指纹（跨入口环境变量稳定，不因启动器环境穿透失效）。 */
export function 计算生成输入指纹(
  根目录: string,
  名称: string,
  输出路径们: readonly string[],
  命令: readonly string[],
): string {
  let 输出集 = new Set(输出路径们.map((文件): string => path.resolve(文件)))
  let 文件们 = 按生成器收集输入文件(根目录, 名称)
  return 计算文件指纹(
    根目录,
    文件们.filter((文件): boolean => {
      if (fs.existsSync(文件) === false) return false
      let 绝对 = path.resolve(文件)
      for (let 输出 of 输出集) {
        if (绝对 === 输出 || 绝对.startsWith(`${输出}${path.sep}`)) return false
      }
      return true
    }),
    JSON.stringify({
      版本: 4,
      名称,
      命令,
      node: process.version,
      平台: process.platform,
      环境: 读取生成环境变量摘要(),
    }),
  )
}
