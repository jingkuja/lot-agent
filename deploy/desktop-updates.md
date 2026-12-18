# 桌面端更新与发布

## 一条命令构建完整发布包

在 macOS 构建机上安装项目依赖。已有客户端升级时沿用原签名密钥和更新地址。首次搭建时才执行以下命令生成密钥，妥善备份私钥，禁止提交到仓库或上传到下载服务器。

```bash
install -d -m 700 "$HOME/.lot-agent-release"
node deploy/desktop-release.mjs keygen \
  --private "$HOME/.lot-agent-release/update-private.pem" \
  --public "$HOME/.lot-agent-release/update-public.pem"
```

选用高于当前发布版本的稳定版本号，例如 `pnpm release:desktop 0.3.3`。如需自定义更新地址，在构建前设置 `LOT_DESKTOP_UPDATE_URL`，使用以 `/updates/stable/` 结尾的 HTTPS 地址。默认地址为 `https://todoucloud.com/updates/stable/`。

在 `packages/desktop/release/publish-<版本号>/` 中找到发布压缩包和对应的 SHA-256 校验文件。发布包包含 macOS ARM64、macOS Intel 和 Windows x64 安装文件、签名清单、公钥及服务器脚本。构建命令不会自动上传。

## 首次配置 Nginx

1. 在服务器准备 Node.js 20 以上版本和可写的发布目录。默认目录为 `/www/wwwroot/todoucloud.com/updates/stable`，可通过 `DESKTOP_PUBLISH_ROOT` 修改。
2. 在 HTTPS 站点的 `server` 块内引入发布包中的 `nginx-updates.locations.conf`，按实际站点调整静态根目录。暂存目录必须禁止公网访问。确保 `/updates/` 下缺失的文件返回 404，`latest.json` 和固定下载入口不被缓存。
3. 用 `nginx -t` 检查配置，通过后重载 Nginx。首次发布成功后再引入 `nginx-downloads.locations.conf`，替换冲突的旧下载入口，重新检查并重载。

## 发布与验收

核对压缩包校验值并解压到私有暂存目录。进入解压目录，确认 `update-public.pem` 与构建机保留的公钥相同，按包内 `README.zh-CN.md` 执行 `sha256sum -c SHA256SUMS`，全部通过后再运行 `bash ./publish-all.sh`。

发布脚本逐个平台核对签名、文件和公网下载内容，通过后才切换对应的更新清单。若中途失败，检查公网地址、目录权限和缓存，修复后可使用同一份发布包重试。已上线版本需要修复时请构建更高版本。

分别检查 `mac-arm64`、`mac-x64` 和 `win-x64` 下的 `latest.json` 与官网下载入口。从旧版客户端检查更新，下载后重启，确认版本和本地数据正常。
