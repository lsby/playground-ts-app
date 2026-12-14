import { Parcel基础参数, 测试环境文件, 测试调试环境 } from '../model/task-common'
import { 命令, 定义任务 } from '../model/task-runner'

export let 构建任务表 = 定义任务({
  // 编译
  'compile:service': {
    说明: '编译服务端 TypeScript',
    运行: [命令('tsc', '--project', './tsconfig.build.json'), 命令('tsc-alias', '-p', './tsconfig.build.json', '-f')],
    公开: false,
  },
  'build:standalone-shells': {
    说明: '本地编译纯前端离线独立运行壳 (需要 Zig)',
    运行: 命令('tsx', 'scripts/public/offline/build-standalone-shells.ts'),
    传递参数: true,
  },

  // 打包
  'bundle:web': {
    说明: '打包普通 Web 前端',
    运行: 命令('parcel', ...Parcel基础参数, '--dist-dir', 'dist/src/web'),
    公开: false,
  },
  'bundle:web-no-scope-hoist': {
    说明: '以禁用 Scope Hoisting 的方式打包 Web 前端',
    运行: 命令('parcel', ...Parcel基础参数, '--no-scope-hoist', '--dist-dir', 'dist/src/web'),
    公开: false,
  },
  'bundle:web-test': {
    说明: '打包测试使用的 Web 前端',
    运行: 命令('parcel', ...Parcel基础参数, '--dist-dir', 'test-outputs/web-test'),
    公开: false,
  },
  // 纯构建（仅依赖增量生成与清理，不重复执行静态检查与自动修复）
  'build:post': { 说明: '执行构建后处理', 运行: 命令('tsx', 'scripts/post-build/index.ts'), 公开: false },
  'build:all:raw': {
    说明: '生成并构建服务端和 Web（不运行修复和检查）',
    依赖: ['generate:all', 'clean:all', 'compile:service', 'bundle:web', 'build:post'],
    需要环境文件: true,
    公开: false,
  },
  'build:web:raw': {
    说明: '生成并构建普通 Web（不运行修复和检查）',
    依赖: ['generate:all', 'clean:web', 'bundle:web'],
    需要环境文件: true,
    公开: false,
  },
  'build:web:no-scope-hoist:raw': {
    说明: '生成并构建禁用 Scope Hoisting 的 Web（不运行修复和检查）',
    依赖: ['generate:all', 'clean:web', 'bundle:web-no-scope-hoist'],
    需要环境文件: true,
    公开: false,
  },
  'build:web:pure-frontend:raw': {
    说明: '生成并构建纯前端版本（不运行修复和检查）',
    依赖: ['generate:all', 'clean:web', 'bundle:web-no-scope-hoist'],
    需要环境文件: true,
    公开: false,
  },

  // 构建（默认包含增量生成、自动修复与补充检查）
  'build:all': {
    说明: '生成、自愈并构建服务端和 Web',
    依赖: ['tidy:all', 'clean:all', 'compile:service', 'bundle:web', 'build:post'],
    需要环境文件: true,
  },
  'build:web': { 说明: '生成、自愈并构建普通 Web', 依赖: ['tidy:all', 'clean:web', 'bundle:web'], 需要环境文件: true },
  'build:web:no-scope-hoist': {
    说明: '生成、自愈并构建禁用 Scope Hoisting 的 Web',
    依赖: ['tidy:all', 'clean:web', 'bundle:web-no-scope-hoist'],
    需要环境文件: true,
  },
  'build:web:pure-frontend': {
    说明: '生成、自愈并构建纯前端版本',
    依赖: ['tidy:all', 'clean:web', 'bundle:web-no-scope-hoist'],
    需要环境文件: true,
  },
  'build:web:test': {
    说明: '复用或重新构建 Web 测试前端',
    环境文件: 测试环境文件,
    环境变量: 测试调试环境,
    运行: 命令('tsx', 'scripts/test/prepare-web-build.ts'),
  },
  'build:web:test:bundle': {
    说明: '清理并打包 Web 测试前端',
    环境文件: 测试环境文件,
    依赖: ['clean:web-test', 'bundle:web-test'],
    公开: false,
  },
})
