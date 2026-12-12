# 项目配置密钥恢复

当本地 `.project-config.key` 丢失，但已提前通过 `npm run task -- setup:github-config-key` 将完整密钥内容备份至 GitHub Actions Secret `PROJECT_CONFIG_KEY_FILE` 时，可通过仓库内置的临时 RSA 非对称加密工作流安全取回密钥。

## 恢复步骤

1. **生成临时恢复密钥对**

   ```powershell
   npm run task -- key:prepare-recovery
   ```

   命令会在被 Git 忽略的 `.key-recovery/` 目录下生成 3072 位临时 RSA 私钥 `private.pem` 与公钥 `public-key.txt`，并在终端打印可公开的 base64 DER/SPKI 公钥。

2. **手动触发 GitHub Actions 恢复工作流**

   在 GitHub 仓库的 Actions 页面打开 **Recover project config key**（`.github/workflows/recover-config-key.yml`），选择默认分支，将上一步输出的临时公钥填入 `recovery_public_key` 后手动运行。

   工作流仅检出 `scripts/setup/encrypt-recovery-key.mjs`，使用该临时公钥通过 `RSA-OAEP-SHA256` 加密 `PROJECT_CONFIG_KEY_FILE`，并上传名为 `project-config-key-recovery` 的产物（保留 1 天）。工作流日志和产物均不包含明文密钥。

3. **下载产物并还原密钥**

   下载并解压 `project-config-key-recovery` 产物，得到 `recovery-payload.json` 后执行：

   ```powershell
   npm run task -- key:restore <recovery-payload.json 的绝对路径>
   ```

   脚本会使用 `.key-recovery/private.pem` 解密并写回 `.project-config.key`，随后自动扫描 `.env/` 下所有开启 `CONFIG_ENCRYPTION=true` 的环境文件进行解密校验；若校验失败会自动移除刚写入的密钥。

4. **清理临时痕迹**

   确认还原成功后，手动删除本地 `.key-recovery/` 目录，并按需删除 GitHub Actions 上对应的运行记录。

## 注意事项

- `.project-config.key` 已存在时，`key:restore` 会直接拒绝覆盖。
- 切勿将 `.key-recovery/private.pem` 或 `.project-config.key` 提交至 Git（两者均已在 `.gitignore` 中忽略）。
