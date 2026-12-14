import { Electron生产环境文件, Sea生产环境文件, Web生产环境文件, 纯前端生产环境文件 } from '../model/task-common'
import { 命令, 定义任务 } from '../model/task-runner'
import { 准备Docker发布参数 } from '../prepare/release-docker'
import { 准备Electron发布参数 } from '../prepare/release-electron'
import { 准备发布测试参数, 准备完整发布参数 } from '../prepare/release-test'
import { 准备发布版本参数 } from '../prepare/release-version'
import { 准备网站发布参数 } from '../prepare/release-web'

export let 发布任务表 = 定义任务({
  // capacitor
  'capacitor:init': { 说明: '初始化 Capacitor', 运行: 命令('cap', 'init'), 传递参数: true, 运行时终端输入: true },
  'capacitor:add:android': {
    说明: '添加 Android 平台',
    运行: 命令('cap', 'add', 'android'),
    传递参数: true,
    运行时终端输入: true,
  },
  'capacitor:sync:android': {
    说明: '构建并同步 Android 平台',
    依赖: ['build:web'],
    需要环境文件: true,
    运行: [命令('tsx', 'scripts/web/check-android-web-assets.ts'), 命令('cap', 'sync', 'android')],
    传递参数: true,
  },
  'capacitor:open:android': { 说明: '打开 Android 工程', 运行: 命令('cap', 'open', 'android'), 传递参数: true },

  // 发行
  'public:web:oss': {
    说明: '构建并按确认参数同步纯前端网站至阿里云 OSS',
    运行: 命令('tsx', 'scripts/public/release-oss-aliyun.ts'),
    准备运行: 准备网站发布参数,
    传递参数: true,
  },
  'public:web:github-pages': {
    说明: '构建并发布纯前端网站至 GitHub Pages',
    运行: 命令('tsx', 'scripts/public/release-github-pages.ts'),
    传递参数: true,
    准备运行: 准备网站发布参数,
  },
  'pwa:keygen': {
    说明: '生成离线版本的 Ed25519 签名密钥, 私钥加密写入 .env/.env.publish.web; 已有私钥时需加 --rotate 轮换',
    运行: 命令('tsx', 'scripts/public/offline/keygen.ts'),
    传递参数: true,
  },
  'pwa:patch': {
    说明: '签发离线版本补丁, 参数 --desc <补丁描述.json> --out <补丁文件>; 私钥读取自发布配置, 签完立即验签',
    运行: 命令('tsx', 'scripts/public/offline/offline-patch.ts'),
    传递参数: true,
  },
  'pwa:package': {
    说明: '从已构建的离线产物打离线安装包, 参数 --platform <oss|github-pages> [--version <版本号>] [--out <文件>]',
    运行: 命令('tsx', 'scripts/public/offline/offline-package.ts'),
    传递参数: true,
  },
  'pwa:diagnostics': {
    说明: '校验并查看诊断包, 参数 --file <诊断包.json> [--export-db <输出.db>]',
    运行: 命令('tsx', 'scripts/public/offline/offline-diagnostics.ts'),
    传递参数: true,
  },
  'public:web:offline-preview': {
    说明: '在 127.0.0.1 上预览已构建的离线版本网站, 参数 --platform <oss|github-pages> --port <端口>',
    运行: 命令('tsx', 'scripts/public/offline/preview-server.ts'),
    传递参数: true,
  },
  'build:web:publish': {
    说明: '按已启用平台和公共路径构建网站发布产物',
    运行: 命令('tsx', 'scripts/public/build-websites.ts'),
    公开: false,
  },
  'public:docker:local': {
    说明: '执行本地 Docker 发布',
    运行: 命令('tsx', 'scripts/public/release-docker-local.ts'),
    传递参数: true,
    运行时终端输入: true,
  },
  'public:docker:remote': {
    说明: '执行远程 Docker 发布',
    运行: 命令('tsx', 'scripts/public/release-docker-remote.ts'),
    准备运行: 准备Docker发布参数,
    传递参数: true,
  },
  'public:electron': {
    说明: '构建 Electron 发布包',
    环境文件: Electron生产环境文件,
    依赖: ['build:all', 'db:push:prod:electron'],
    准备运行: 准备Electron发布参数,
    运行: 命令('tsx', 'scripts/public/release-electron.ts'),
    传递参数: true,
  },
  'public:npm': {
    说明: '构建并发布 NPM 包',
    环境文件: Web生产环境文件,
    依赖: ['build:all', 'db:push:prod:web'],
    运行: 命令('tsx', 'scripts/public/release-npm.ts'),
    传递参数: true,
  },
  'public:sea': {
    说明: '构建 SEA 发布包',
    环境文件: Sea生产环境文件,
    依赖: ['build:all', 'db:push:prod:sea'],
    运行: 命令('tsx', 'scripts/public/release-sea.ts'),
    传递参数: true,
  },
  'public:web:pure-frontend': {
    说明: '构建纯前端发布目录',
    环境文件: 纯前端生产环境文件,
    依赖: ['build:web:pure-frontend'],
    运行: 命令('tsx', 'scripts/public/release-pure-frontend.ts'),
    传递参数: true,
  },

  // 发布
  'release:test': {
    说明: '按发布选项运行或跳过单元测试',
    准备运行: 准备发布测试参数,
    传递参数: true,
    运行: 命令('node', '--import', 'tsx', 'scripts/release/test-before-release.ts'),
    公开: false,
  },
  'release:verify': {
    说明: '按选择运行单元测试、整理检查并完成构建',
    依赖: ['release:test', 'build:all'],
    参数传递目标: 'release:test',
    公开: false,
  },
  'release:version': {
    说明: '交互式选择新版本号',
    运行: 命令('bumpp', '--no-commit', '--no-tag', '--no-push'),
    准备运行: 准备发布版本参数,
    传递参数: true,
    公开: false,
  },
  'release:all': {
    说明: '构建、提交、打标签并推送新版本',
    环境文件: Web生产环境文件,
    依赖: ['release:version', 'release:verify'],
    准备运行: 准备完整发布参数,
    传递参数: true,
    运行: 命令('tsx', 'scripts/release/release.ts'),
  },
  'release:push': {
    说明: '推送当前的发布提交与版本标签到远程仓库',
    运行: 命令('tsx', 'scripts/release/release.ts', '--push-only'),
  },
})
