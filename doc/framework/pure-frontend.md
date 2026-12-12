# 纯前端 (Pure Frontend) 架构与规范

## 定位

- 纯前端模式用于无需部署后端的场景: 页面和静态资源通过网络加载, 接口逻辑和数据库在浏览器内运行。
- 普通 Web 与纯前端模式默认按有网络的环境使用, 不承诺离线可用, 也不注册 Service Worker 或预缓存离线资源。需要完全离线, 版本留存, 回退和本地维护时, 可以开启离线版本 (发布配置 `ENABLE_OFFLINE=true`), 见 [pwa-offline-design.md](pwa-offline-design.md)。
- 框架不提供本地与远程数据同步、冲突合并或多端一致性机制, 有此需求的项目自行实现。

## 核心组件

- `src/web/global/manager/api-manager.ts` 根据构建目标选择请求通道: 普通 Web 请求服务端, 纯前端请求 API Worker。
- Worker 通信及跨标签页写入锁由 `src/web/global/manager/pure-frontend-client.ts` 负责。
- 接口逻辑在 `src/web/pure-frontend/pure-frontend-api-worker.ts` 中执行, 使用本机 JWT 认证, 不依赖远程认证服务。
- SQLite Worker 位于 `src/web/pure-frontend/local-sqlite-worker.ts`, 数据依托 IndexedDB 持久化, 刷新页面后保留。
- SQLite Worker 每次打开连接时立即开启并校验外键约束，包括无需执行迁移的连接；迁移仅在执行期间临时关闭约束，提交或回滚后必须恢复并校验开启状态，开启失败时阻止继续使用数据库。
- 对 Node 运行时的模拟实现在 `src/web/mock/` 中, 通过 `package.json` 的 `browser` 与 `alias` 字段进行替换配置。

## 生成与配置

- 构建系统派生浏览器可用接口列表 `src/web/pure-frontend/local-api-list.ts` 和数据库迁移清单 `src/web/pure-frontend/local-schema.ts`。
- 只有明确声明 `{ 浏览器支持: '纯前端' }` 的接口才会被生成器收录, 表示接口及其依赖可以打包到浏览器; 普通 Web 中这些接口仍在服务端执行。
- 登录接口示例见 `src/interface/demo/auth/is-login/index.ts`, 用户配置示例见 `src/interface/user/get-user-config/index.ts`。
- 浏览器数据库执行 `prisma/migrations/` 中的迁移链, 通过 `_prisma_migrations` 记录和校验迁移, 迁移失败时明确报错。
- API Worker 与 SQLite Worker 使用 `new Worker(new URL(源码路径, import.meta.url))` 声明, 由 Parcel 统一跟踪、生成带内容哈希的资源及依赖, 不再独立构建或监听 API Worker。`--public-url` 同时控制页面和 Worker 的资源路径, 支持子目录部署。
- 仅纯前端构建会生成 API Worker 及 SQLite 资源, 普通 Web 构建不包含这些数据库运行资源。

## 运行与并发

- 开发时必须运行完整的 `npm run task -- dev:pure-frontend`, 同时监听本地 API 列表、数据库迁移清单和 Worker 的更新。
- 本地 API 调用和数据库管理命令必须持有 Web Locks 排他锁, 防止多标签页同时写入 IndexedDB 中的 SQLite 数据库。
- 登录和退出只处理认证状态, 不执行数据同步、快照替换或恢复操作。
