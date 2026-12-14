import {
  完整调试环境,
  生成API列表命令,
  生成API类型命令,
  生成Web页面入口命令,
  生成本地API列表命令,
  生成本地Schema命令,
} from '../model/task-common'
import { 命令, 定义任务, type 命令配置 } from '../model/task-runner'

function 创建缓存生成命令(名称: string, 输出路径: string, 原命令: 命令配置): 命令配置 {
  return 命令('tsx', 'scripts/gen/cached-run.ts', 名称, 输出路径, '--', 原命令.程序, ...原命令.参数)
}

let 生成数据库类型命令 = 命令('prisma', 'generate')
let 生成应用元信息命令 = 命令('tsx', 'scripts/gen/gen-meta-info.ts')

export let 生成任务表 = 定义任务({
  // 生成（默认均带增量缓存）
  'generate:db-type': {
    说明: '生成 Kysely 数据库类型（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('db-type', 'src/types/db.ts', 生成数据库类型命令),
    环境变量: { DB_PATH_PRISMA: 'file:./db/generate-types.db' },
    公开: false,
  },
  'generate:api-list': {
    说明: '生成 API 接口列表（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('api-list', 'src/interface/interface-list.ts', 生成API列表命令),
    环境变量: 完整调试环境,
    公开: false,
  },
  'generate:api-type': {
    说明: '生成 API 接口类型（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('api-type', 'src/types/interface-type.ts', 生成API类型命令),
    环境变量: 完整调试环境,
    公开: false,
  },
  'generate:web-page-entry': {
    说明: '生成 Web 页面精确入口（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('web-page-entry', 'src/web/page/entry', 生成Web页面入口命令),
    公开: false,
  },
  'generate:local-api-list': {
    说明: '生成纯前端本地 API 列表（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('local-api-list', 'src/web/pure-frontend/local-api-list.ts', 生成本地API列表命令),
    公开: false,
  },
  'generate:local-schema': {
    说明: '生成纯前端本地数据库 Schema（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('local-schema', 'src/web/pure-frontend/local-schema.ts', 生成本地Schema命令),
    公开: false,
  },
  'generate:meta': {
    说明: '生成应用元信息（输入和输出未变化时跳过）',
    运行: 创建缓存生成命令('meta', 'src/app/meta-info.ts', 生成应用元信息命令),
    公开: false,
  },
  'generate:all': {
    说明: '生成全部派生文件（复用未变化的生成结果）',
    依赖: [
      'generate:db-type',
      'generate:api-list',
      'generate:api-type',
      'generate:web-page-entry',
      'generate:local-api-list',
      'generate:local-schema',
      'generate:meta',
    ],
  },
  'generate:all:fast': { 说明: 'generate:all 的兼容别名', 依赖: ['generate:all'], 公开: false },
  'generate:all:force': {
    说明: '强制全量重新生成全部派生文件（跳过缓存）',
    运行: [
      生成数据库类型命令,
      生成API列表命令,
      生成API类型命令,
      生成Web页面入口命令,
      生成本地API列表命令,
      生成本地Schema命令,
      生成应用元信息命令,
    ],
    环境变量: { ...完整调试环境, DB_PATH_PRISMA: 'file:./db/generate-types.db' },
    公开: false,
  },
})
