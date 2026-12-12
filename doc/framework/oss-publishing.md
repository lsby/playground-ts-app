# 纯前端网站发布

网站可以发布到阿里云 OSS、GitHub Pages，或同时发布到两个平台。运行常用命令 `npm run release:all` 选择新版本，工具通过 bumpp 更新版本号，完成单元测试和构建，再提交、创建版本标签并推送当前版本。标签推送触发网站 CI，普通提交和 PR 只运行检查。

日常手动发布可运行 `npm run task`，在任务菜单中选择 `public:web:oss` 或 `public:web:github-pages`，并在准备阶段确认。两个发布任务也可按名称调用，独立执行发布，不修改版本号。

## 平台与公共路径

正式配置位于 `.env/.env.publish.web`。`ENABLE_OSS`、`ENABLE_GITHUB_PAGES` 分别控制平台开关，值为 `true` 或 `false`；`OSS_PUBLIC_PATH`、`PAGES_PUBLIC_PATH` 指定各平台的资源公共路径，必须以 `/` 开始和结束，例如 `/my-app/`。域名主页使用 `/`，GitHub Pages 项目网站通常使用 `/<仓库名>/`。

内部任务 `npm run task -- build:web:publish` 为所有启用的平台构建产物。公共路径相同时只构建一次，然后复制给两个平台；路径不同时分别构建。OSS 产物位于 `dist/web-publish/oss`，Pages 产物位于 `dist/web-publish/github-pages`。构建复用纯前端生产环境、代码生成与静态检查，页面、API Worker、SQLite Worker 和 WASM 由 Parcel 一起打包。

产物中的 `release-info.json` 记录真实 Git 提交与工作区状态，`website-build.json` 记录构建提交和公共路径。复用产物上传要求当前工作区干净、产物来自当前 HEAD 且公共路径匹配。生成或自动格式化若修改源码，应先提交再构建。

## OSS 发布

OSS 配置位于 `.env/.env.oss-aliyun`，包含 `OSS_REGION`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET`、`OSS_BUCKET`、`OSS_PREFIX` 和 `OSS_ROOT_ALLOWED_DIRECTORIES`。未启用 OSS 时凭证字段可以显式留空；实际发布时凭证必须完整。子目录站点的 `OSS_PREFIX` 使用 `my-app/`，并与 `OSS_PUBLIC_PATH` 对应。

`OSS_PREFIX=""` 表示 Bucket 根站点。根站点只检查并上传本次产物的精确文件名，不列出整个 Bucket；产物中的一级目录必须在 `OSS_ROOT_ALLOWED_DIRECTORIES` 中明确授权，用逗号分隔，例如 `public,worker-assets,demo`。根站点禁止批量删除，其他产品目录不受影响。网站产物禁止符号链接、隐藏文件与特殊文件。

```bash
# 只构建 OSS 产物，不读取访问凭证、不连接云端
npm run task -- public:web:oss -- --build-only
# 复用产物，读取云端文件并展示同步计划
npm run task -- public:web:oss -- --upload-only
# 确认后上传
npm run task -- public:web:oss -- --upload-only --yes
```

不带 `--upload-only` 时先构建。上传按 MD5 比较文件，先更新资源，再更新 HTML；带内容哈希的资源使用长期缓存，其他文件使用 `no-cache`。默认保留旧资源，子目录站点可在检查计划后加 `--yes --delete` 清理该前缀下的旧文件。`--build-only` 必须单独使用。

交互式运行且未指定参数时，任务会在构建前询问是否发布，确认后构建并上传。显式指定参数时按参数执行；无交互环境通过 `--yes` 确认上传。

## GitHub Pages 发布

```bash
npm run task -- public:web:github-pages -- --build-only
npm run task -- public:web:github-pages
npm run task -- public:web:github-pages -- --yes
```

手动发布通过 GitHub CLI 的现有登录触发当前分支的 CI，并只选择 GitHub Pages 平台。先正常提交并推送当前分支，保持工作区干净；工具会确认 `origin` 同名分支的提交与当前 HEAD 一致，再触发工作流。GitHub CLI 需要已登录，当前 checkout 需要位于分支。

普通分支可以直接手动发布，无需先升级版本或创建版本标签。CI 从所选分支构建并部署网站；`--build-only` 仅在本地准备 Pages 产物。

CI 使用 GitHub 官方 Pages artifact 与部署 action，直接部署 build 作业保存的产物，不重新构建。在仓库 Settings → Pages 中选择 GitHub Actions，并允许 `github-pages` 环境接受实际发布分支（通常为 `main` 或 `master`）和 `v*` 版本标签的部署。

## 版本 CI

将 `.github/workflows/deploy-pages.yml.example` 启用为 `.yml`。示例支持 `main`、`master` 的提交与 PR 检查，标签发布要求 `v*` 标签与 `package.json` 版本完全一致。手动运行可选择已推送分支或已有版本标签，以及 `all`、`oss`、`github-pages` 目标。

`check` 完成后运行 `build`，再分别执行 `publish-oss` 与 `publish-pages`；两个发布作业只依赖 `build`，其中一个失败不会阻止另一个。发布作业复用同一版本的构建产物；两个平台更新并非原子操作，失败后可单独重跑对应作业。

## 离线版本 (PWA)

设计见 [pwa-offline-design.md](pwa-offline-design.md)。该功能默认关闭，`.env/.env.publish.web` 中的三项配置控制它：

- `ENABLE_OFFLINE`：`true` 或 `false`。为 `false` 时构建流程与产物和原来完全一致。
- `PWA_SIGNING_PRIVATE_KEY`：Ed25519 签名私钥（PKCS8 DER 的 base64），只由发布脚本读取，不会注入前端，构建结束前会扫描产物确认不含私钥。
- `PWA_SIGNING_PUBLIC_KEYS`：公钥列表（逗号分隔，每项是 32 字节原始公钥的 base64）。构建时注入外壳，供浏览器验签；换密钥时新旧公钥并存。

`ENABLE_OFFLINE=true` 时私钥或公钥为空、私钥对应的公钥不在列表中，构建立即报错。

### 生成密钥

```bash
# 先开启配置加密（私钥只允许加密保存）
npm run task -- env:enable-encryption
# 首次生成密钥对
npm run task -- pwa:keygen
# 轮换：生成新私钥替换旧私钥，新公钥追加到公钥列表，旧公钥保留
npm run task -- pwa:keygen -- --rotate
```

配置未加密时任务拒绝写入；已有私钥时不加 `--rotate` 也拒绝。私钥不会打印到终端。`.project-config.key` 丢失等于私钥丢失，务必离线备份。

### 产物结构

启用后每个平台的产物目录如下（`v/` 下只有本次构建的版本）：

```
<产物目录>/
├─ index.html, recovery.html, sw.js, *.js ...   外壳：引导页、恢复页、启动器（sw.js 固定在根目录）
├─ shell-manifest.json                          外壳文件清单
├─ versions.json / versions.sig                 版本列表（latest）与签名
├─ release-info.json, website-build.json
└─ v/<版本号>/                                  业务应用，公共路径为 <公共路径>v/<版本号>/
   ├─ index.html 及其资源
   ├─ manifest.json                             文件清单（路径、sha256、大小、最新迁移、提交）
   └─ manifest.sig                              对 manifest.json 原始字节的签名
```

版本号取 `package.json` 的 `version`。使用 OSS 根站点（`OSS_PREFIX=""`）时，需要把 `v` 加入 `OSS_ROOT_ALLOWED_DIRECTORIES`。

### 补丁、离线安装包与诊断包

三个开发者任务都是纯参数、无交互，格式定义见 `src/model/offline-version/offline-maintenance.ts`。

```bash
# 签发补丁：私钥读取自加密发布配置，签完立即用公钥列表验签，私钥不会打印
npm run task -- pwa:patch -- --desc patch.json --out fix-1.2.3.lsbypatch
# 从已构建的离线产物打离线安装包（打包前先校验清单签名和逐文件哈希）
npm run task -- pwa:package -- --platform oss [--version 1.2.3] [--out 路径]
# 校验并查看用户发来的诊断包，可把内嵌的数据库导出为 .db
npm run task -- pwa:diagnostics -- --file diagnostics.json [--export-db 导出.db]
```

补丁描述文件（JSON，`codeFile` 相对描述文件所在目录；`id` 可省略，省略时自动生成）：

```json
{
  "description": "给用户看的说明",
  "versions": ["1.2.3"],
  "latestMigration": null,
  "kind": "sql",
  "codeFile": "fix.sql"
}
```

- `versions`：适用的版本号列表；`latestMigration` 非 null 时要求当前版本清单的迁移列表最后一项与之相同 (清单没有迁移列表的旧版本一律拒绝)；`kind` 为 `sql` 或 `js`。
- 补丁文件是外层 JSON，`payload` 是载荷 JSON 字节的 base64，`signature` 是对载荷原始字节的 Ed25519 签名，与版本共用同一把密钥。
- 离线安装包是二进制文件：魔数 `LSBYOFP1`，4 字节大端头长度，JSON 头，随后是各文件内容依次拼接（包含 `manifest.json` 与 `manifest.sig`）。包本身不再签名，安装时走与在线安装相同的验签和哈希校验。
- 构建离线网站时会自动存档当前版本的安装包到 `dist/offline-packages/<版本>-<平台>.lsbyofp`。该目录被 git 忽略，也不在任何平台产物目录内，不会被上传。同一版本在不同平台公共路径不同，包内容也不同，所以按平台分别存档；请自行备份这些文件，服务器上不会保留历史版本。

### 本地预览

构建后可在本机验证离线安装（Service Worker 要求安全上下文，`localhost` 可用）：

```bash
npm run task -- public:web:oss -- --build-only
npm run task -- public:web:offline-preview -- --platform oss --port 8787
```

服务只监听 127.0.0.1，把产物挂在对应的公共路径下，访问地址会在终端打印。按 Ctrl+C 停止。

## 配置加密

正式环境文件均须显式填写全部字段。`CONFIG_ENCRYPTION` 选择明文或逐项加密，配置读取复用项目现有机制，OSS 凭证不会注入前端。写入真实凭证前可运行 `npm run task -- env:enable-encryption`；人工编辑加密配置使用 `env:decode`、`env:encode`。

GitHub Actions 通过 `PROJECT_CONFIG_KEY_FILE` Secret 恢复 `.project-config.key` 原文，可运行 `npm run task -- setup:github-config-key` 配置。工作流只在内存中读取解密配置，结束后清理密钥文件；密钥与 `.decode` 不得入库。
