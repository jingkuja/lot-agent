# Lot Agent 桌面客户端（packages/desktop）

Electron 默认内置本地后端，支持 macOS（arm64 / x64）和 Windows（x64）。模型和云端服务按需连接。

## 架构

```text
Electron 主进程
  ├── 前端窗口 → 127.0.0.1 临时端口 → web-dist 与同源代理
  ├── backend.ts → Electron Node 子进程 → Hono / SQLite / 本地执行器
  └── preload 与工具桥接 → 文件授权、下载、通知、系统安全存储
```

- `local-server.ts` 校验回环 Host、Origin 和当前窗口的会话凭证。代理将第二个临时令牌附在内置服务请求上。两者均不写入配置文件。切到远端时不得转发这些凭证。
- `backend.ts` 只向子进程传入必要环境变量。`LOT_ROOT` 指向随包资源，`LOT_DATA_DIR` 指向 `userData/data`。退出或主进程意外断开 IPC 时子进程关闭任务与数据库。
- `agent.db`、用户附件、生成物和回执保存在 `userData/data` 下。`userData/master-key.enc` 受 Electron `safeStorage` 保护。密钥缺失或无法解密时拒绝覆盖已有数据。备份需完整退出应用并保留整个目录和系统钥匙串。旧远程服务数据不会自动复制到本地。
- 前端桥接口见 `packages/web/src/types/desktop.ts`，对应实现为 `packages/desktop/src/preload/index.ts`。

## 开发

在仓库根目录执行 `pnpm dev:desktop`。脚本构建 core、server、web 和 desktop，随后启动本机服务与窗口。无需另起服务，也无需设置数据库密码或模型环境变量。修改代码后重新运行此命令。浏览器版热更新可用 `pnpm dev`。

## 打包

```bash
pnpm dist:desktop
pnpm dist:desktop:mac
pnpm dist:desktop:win
pnpm dist:desktop --mac --arm64 --dir --publish never
```

`scripts/pack.mjs` 依次重建各包，再调用 electron-builder。`scripts/pack-backend.mjs` 按目标平台和架构从锁文件安装生产依赖，带上服务端、字体、技能和默认配置。成品不会复制源码目录的 `.env`、开发用 MCP 命令、数据库或用户密钥。

独立版忽略早期版本自动保存的默认服务器。需要连接指定远端时可使用 `--server-url https://example.com`，该选择会保留到下次启动。`--local` 参数优先级最高，可切回本地。发布时可显式设置 `LOT_DESKTOP_DEFAULT_SERVER_URL`。切换服务后重新进行本机工具授权。

构建产物保存在 `packages/desktop/release/`。

在 Mac 上生成包含三平台安装包、签名清单和服务器脚本的完整发布压缩包，可直接运行 `pnpm release:desktop 0.3.3`。使用高于已发布版本的版本号，无需手改 `package.json`。此命令的产物按版本存放，完整说明见 [一条命令构建发布包](../deploy/desktop-updates.md#一条命令构建完整发布包)。

- macOS：`linquclaw-<version>-mac-arm64.dmg / -mac-x64.dmg`（及 `.zip`）
- Windows：`linquclaw-<version>-win-x64.exe`（NSIS，per-user 安装免管理员）。
  NSIS 交叉构建无需 Wine，macOS 上可直接出包（已验证）；正式发布建议在
  对应平台或 CI matrix 上构建。

### Windows 机器上出包

```powershell
pnpm install --frozen-lockfile
pnpm run dist:desktop         # Windows 上默认即出 NSIS x64
```

国内网络拉不动 Electron / electron-builder 二进制时先设镜像：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
```

应用图标使用 `packages/web/src/assets/lot/app-icon.svg`。macOS 菜单栏使用单色模板自动适配深浅外观，Windows 使用彩色托盘图标。执行 `pnpm --filter @lot-agent/desktop run icons` 可通过工作区的 sharp 重新生成 PNG，electron-builder 打包时转为 ICNS 或 ICO。

桌面端与 Web 端共享乐乐欢迎页、侧栏和模型设置。站酷快乐体随应用打包，首次启动时点击输入框内的「配置模型」可进入对应的文字、图片或视频配置。打包时没有配置更新源的版本隐藏更新入口。

## 签名与公证（macOS）

默认 `electron-builder.yml` 中 `mac.identity: null` 出**未签名**包（首次打开需
右键 → 打开）。正式发布：

1. 删除 `identity: null`；
2. 配置环境变量：
   - `CSC_LINK` / `CSC_KEY_PASSWORD` — Developer ID Application 证书（p12 base64）
   - `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` — 公证
     （electron-builder 自动执行 notarize）

Windows 签名：`CSC_LINK` 指向代码签名证书即可，electron-builder 自动签 exe。

## 自动更新

自 `0.2.0` 起支持固定 HTTPS 更新源和 Ed25519 签名清单：Mac 无开发者账号时自动下载 ZIP，点击重启后独立辅助进程替换应用，失败可用 DMG 手动安装；Windows 使用 NSIS 更新。更新源独立于业务服务器，运行中任务和输入框草稿阻止安装。

密钥生成、构建配置、服务器发布脚本、Nginx 配置及验收见 [桌面自动更新与服务器发布](../deploy/desktop-updates.md)。旧客户端需先手动安装一次带更新模块的版本。

## 快捷键（桌面端）

| 快捷键 | 功能 |
|---|---|
| Cmd/Ctrl+N | 当前 Agent 新会话 |
| Cmd/Ctrl+Shift+T | 切换深浅主题 |

## 行为说明

- 关窗默认最小化到托盘（托盘菜单退出）；macOS 点 Dock 图标恢复窗口。
- 生成类任务（图片/视频）完成且窗口失焦时发系统通知 + Dock 角标 /
  任务栏闪烁，聚焦后自动清除。
- 所有下载走系统保存对话框，进度在应用右下角 Toast 展示，完成后可
  「打开 / 所在文件夹」。


## 本地工作目录与 Agent 工具

桌面通用助手在输入框上方常驻显示本地工作目录和选择 / 更换按钮；左下角工具权限菜单也保留目录入口，两处状态同步。正在执行本地任务时，两处均禁止更换目录。通过系统目录选择器授权后，当前桌面会话可以列目录、读取 UTF-8 文件、新建文件、精确替换文件文本、删除单个文件和运行系统命令；点击“停用本地工具”会撤销授权并取消本机任务。目录授权不跨重启、页面重载或服务器切换保留。普通 Web 会话不会获得该授权。

| 工具 | 行为 |
| --- | --- |
| `desktop_list_files` | 列出所选目录内的条目，最多 2000 项 |
| `desktop_read_file` | 读取最多 1 MB 的 UTF-8 文本，结果最多 50000 字符 |
| `desktop_write_file` | 新建文本文件，拒绝覆盖已有文件；父目录需要已存在 |
| `desktop_edit_file` | 精确替换唯一匹配文本；确认后再次核对原文，通过临时文件替换保存 |
| `desktop_delete_file` | 永久删除所选目录内的单个普通文件；拒绝目录和链接，批准期间文件变化则拒绝删除；不依赖命令行 |
| `desktop_bash` | macOS/Linux 使用系统 Bash；默认 30 秒、最多 120 秒；输出超限或取消时终止进程组 |
| `desktop_powershell` | Windows 使用系统 PowerShell 5.1，无需安装 Git Bash；超时和取消使用 taskkill 终止进程树 |

文件新增、读取、编辑和删除由客户端直接处理，不依赖任何 Shell。Windows 命令使用
系统 `System32/WindowsPowerShell/v1.0/powershell.exe`，macOS/Linux 使用系统 Bash；
不搜索 Git、WSL 或用户 PATH 内的同名程序。命令输入和返回结果保留 Unicode，
PowerShell 使用 UTF-8 输出并保留非零退出码，不加载 profile，也不修改系统执行策略。
客户端注册时上报 v2 协议和实际可用 Shell，服务端仅向模型提供对应语法的命令工具。
Shell 不可用时仍提供全部文件工具。新版客户端要求服务端支持 v2，请同步更新两端；
服务端收到旧版客户端的空注册请求时仍只提供原有五个工具，不下发新增操作。

文件工具拒绝相对路径越界、绝对路径、符号链接、硬链接和特殊文件；读取及编辑拒绝二进制，删除支持单个普通二进制文件。文件修改与命令的批准策略由主进程按会话管理，默认“每次确认”；“本次对话确认”需要首次点击“本次对话允许”，后续同一会话自动执行；“完全授权”直接允许当前会话后续操作。新建会话只继承其草稿中明确选择的策略，不会影响其他已有会话。策略与批准仅在主进程内存中保存，重载、停用工具或更换目录后清除。审批在聊天消息区以紧凑卡片展示命令或文件改动，支持拒绝、允许一次、本次对话允许，不弹系统授权窗。**Bash 和 PowerShell 均不是操作系统沙箱**，命令可以访问工作目录之外的文件和网络；权限菜单与命令审批卡片明确说明这一点。命令进程不继承应用的 API Key 等额外环境变量，不加载 profile/rc 文件。系统命令环境不可用时界面提示文件工具仍可使用。

读取的内容和命令输出会作为工具结果发送给远端模型，并沿现有消息 / 执行记录链路保存，界面会在授权入口说明。文件本身由 Electron 主进程处理，服务端不执行 Shell 或访问用户电脑路径。

### 调用链与权限边界

`InputBox / DesktopWorkspace → useDesktopWorkspace → preload → tool-host.ts / tool-approvals.ts → 系统目录选择器 → /api/conversations/:id/desktop-tools/session`。

`DesktopApprovalCards` 从可信 IPC 获取当前会话的待审批操作，批准使用主进程生成的单次 ID；取消、断连或过期后 ID 立即失效。修改权限档位不会自动批准已展示的请求。这里是已有本地工具执行器的批准回调，不新增等待聊天回复的模型工具，也不改变 `endsTurn` 协议。批准后的工具输入、结果或拒绝错误沿现有消息持久化链路保存；临时批准卡片不持久化，重新加载不会恢复可执行按钮。

主进程使用本地服务凭证或显式远端的会话令牌申请短期、单次聊天使用的随机 capability；该值只保存在主进程内存，经 `webRequest` 注入受信任主窗口的指定会话消息 POST。普通 Web 不提供这条本地桥接，服务端不会根据 `clientType`、User-Agent 或普通端类型标记启用工具。此机制验证授权能力的持有与会话归属，不是对客户端二进制的远程证明；即使第三方模拟协议，也不会因此访问已连接桌面端的授权目录或执行器。

服务端 `desktop/broker.ts` 校验用户、会话和单次授权，仅在该请求的工具注册表与执行白名单加入本机工具代理。`tool-host.ts` 在主进程轮询请求，`local-tools.ts` 独立验证名称和参数、执行操作并返回结果。目录路径和 capability 不由模型指定。IPC 校验主窗口、主 frame 与页面来源；新窗口在系统浏览器打开，外部页面不能导航进有本机桥接的窗口。

停止、过期、断线或切换服务器会撤销授权。请求只投递一次，写操作不会自动重试；未知结果沿现有运行恢复机制提示核实。聊天卡片与历史记录显示本地工具名称、输入、输出和错误，Web 可以查看同步历史，但不能借历史记录重新执行本机操作。

工具会话保存在 API 进程内存中。API 重启后本轮授权失效。先核对未确认的写操作，再重新授权。

### 验证

```bash
pnpm --filter @lot-agent/core build
pnpm exec vitest run packages/desktop packages/server/src/desktop packages/server/src/services/agent-service.stream.test.ts packages/core/src/tools/registry.test.ts
pnpm check:desktop-tools:ui  # 需 Playwright + Chrome；PLAYWRIGHT_MODULE 可指定安装路径
pnpm --filter @lot-agent/web build
pnpm --filter @lot-agent/desktop build
pnpm --filter @lot-agent/desktop exec tsc --noEmit
```

UI 脚本使用模拟桌面桥接，验证中文浅色、英文深色、选择 / 停用目录三档权限、批准/拒绝卡片、输入框内位置以及 Web 端隐藏入口；不访问用户本地文件、不调用真实模型。`DESKTOP_SCREENSHOTS_DIR` 可指定已有目录保存截图。文件工具测试只操作临时目录；Windows 命令测试使用系统 PowerShell，无需 Git Bash，且不跳过 Windows，目录链接测试使用 junction。

### 平台验收边界

Windows 界面和 PowerShell 参数、凭证环境隔离、`taskkill` 的模拟验证不代表 Windows 真机通过。Windows x64 普通用户仍需验收：

1. NSIS 安装、启动、重启、窗口/托盘与 DPAPI 凭证保存、读取、退出清理。
2. 真实目录选择器、中文/空格路径、只读 NTFS 权限、三档审批；拒绝后文件不变，失败可见。
3. 无 Git Bash 时的新建/编辑/单文件删除及系统 PowerShell；禁用 Shell 后文件工具仍可用。
4. 长命令及子进程停止/超时，确认进程树终止；跨会话、停用、重载及服务器切换清权。

Intel Mac 真机运行、真实目录授权、真实后端/模型完整聊天链路也需目标环境验收。交叉构建出的安装包和模拟浏览器检查不能替代上述检查。测试入口沿用上方命令，打包及发布见[桌面更新指南](../deploy/desktop-updates.md)。
