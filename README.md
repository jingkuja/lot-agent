# Lot Agent

Lot Agent 是一个面向个人直连模型生态的独立本地 AI 个人助理工作台。系统无需账号登录、外部网关或积分充值，内置 **LLM / 图片 / 视频** 三分类 **模型设置** 统一管理模型凭据与默认调度；包含 React Web 工作台、Electron 桌面端（复用 Web 界面）与微信小程序端。

## 核心特性

- **个人通用助手（`general`）** — 流式对话、模型切换、多格式附件解析（图片、PDF、Word、Excel、CSV、`.pptx`、Markdown、TXT、JSON）、工具调用、会话持久化记忆、桌面端本地工作目录工具调用与个人飞书机器人长连接接入。
- **内置办公与文档能力（整合入通用助手）** — 支持 Word / PDF / Markdown / HTML 文档导出；通过内置技能 [ppt-authoring.md](skills/ppt-authoring.md) 与交互式大纲确认生成并逐页编辑 `.pptx`（可选 LibreOffice + `pdftoppm` 渲染缩略图）；通过 [contract-comparison.md](skills/contract-comparison.md) 与文档解析工具完成新旧合同对比、条款增删与主体差异分析。
- **创建图片 / 创建视频** —
  - **创建图片**：极简生图工作台，支持最多 5 张参考图、清晰度 / 比例 / 张数 / 质量设置与模型选择（OpenAI GPT Image、火山方舟 Seedream），支持异步任务恢复、白底校正、单图分享与下载重试。
  - **创建视频**：支持参考图（最多 9 张）、参考视频（最多 3 段）、参考音频（最多 3 段）与首尾帧上传（火山方舟 Seedance 及自定义 `openai-video` 兼容协议），支持异步状态轮询与任务恢复。
- **极简个人助理界面** — 左侧可收起导航栏支持行内搜索聊天、`新建聊天` 胶囊按钮、`创建图片` / `创建视频` 快捷切换、项目文件夹整理与全类型统一 `聊天` 历史列表，底部常驻 `模型设置` 与紧凑功能菜单（飞书接入、文件管理、语言切换、协议条款）；右侧居中展示悬浮双环发光胶囊输入框，支持浅色 / 深色主题与中 / 英 / 印尼三语（`zh` / `en` / `id`）。

## 三分类模型设置

启动时自动初始化唯一本地用户。模型 API Key 与可选火山引擎 IAM 凭据经 AES-256-GCM 加密后保存在 SQLite 中。对话和附件保存在本机。使用云端模型时，请求仍会发送到所选供应商。

### 内置 10 个官方预设与自定义协议（见 [presets.ts](packages/server/src/model-settings/presets.ts)）

| 分类 | Preset ID | 提供商名称 | 协议 | 默认场景绑定 |
| --- | --- | --- | --- | --- |
| `llm` | `openai` | OpenAI | `openai-responses` | `llm_default` / `llm_utility` |
| `llm` | `anthropic` | Anthropic (Claude) | `anthropic-messages` | `llm_default` / `llm_utility` |
| `llm` | `gemini` | Google Gemini | `gemini` | `llm_default` / `llm_utility` |
| `llm` | `deepseek` | DeepSeek | `openai-chat` | `llm_default` / `llm_utility` |
| `llm` | `moonshot` | Kimi (Moonshot) | `openai-chat` | `llm_default` / `llm_utility` |
| `llm` | `dashscope-llm` | 阿里云百炼（通义千问） | `openai-chat` | `llm_default` / `llm_utility` |
| `llm` | `volcengine-llm` | 火山方舟（豆包 LLM） | `openai-chat` | `llm_default` / `llm_utility` |
| `image` | `openai-image` | OpenAI GPT Image | `openai-images` | `image_default` |
| `image` | `volcengine-seedream` | 火山方舟 Seedream | `volcengine-seedream` | `image_default` |
| `video` | `volcengine-seedance` | 火山方舟 Seedance | `volcengine-seedance` | `video_default` |

三类均支持在前端「模型设置」中新增 **自定义模型 API**（`llm` 支持 `openai-chat` / `openai-responses` / `anthropic-messages` / `gemini`；`image` 支持 `openai-images` / `volcengine-seedream`；`video` 支持 `volcengine-seedance` / `openai-video`）。默认开启 SSRF 防护，屏蔽私网地址与云元数据 IP；如需接入本机或内网自部署推理服务（如 Ollama / vLLM），需显式配置 `MODEL_ALLOW_PRIVATE_URLS=1` 或 `MODEL_ALLOWED_PRIVATE_HOSTS`。

## 技术架构

TypeScript + ESM + pnpm workspace：

| 包 | 职责边界 |
| --- | --- |
| [`@lot-agent/core`](packages/core) | Agent 循环、LLM 提供器（OpenAI / Responses / Anthropic / Gemini / Retry）、图片与视频适配器、工具契约、技能加载与上下文/记忆抽象 |
| [`@lot-agent/server`](packages/server) | Hono HTTP API、本地用户上下文注入、三分类 `model-settings`、火山方舟 IAM 签名、SQLite 仓储、文件生成、飞书与进程内任务调度 |
| [`@lot-agent/web`](packages/web) | React 19 / Vite 个人助理工作台、三分类模型设置弹窗、悬浮胶囊输入与交互卡片 |
| [`@lot-agent/desktop`](packages/desktop) | Electron 客户端（内置 Web 前端和本地后端），提供本地代理、下载、通知、凭据存储与本地工作目录授权 |
| [`@lot-agent/miniprogram`](packages/miniprogram) | 微信小程序原生端（图片 / 视频创作、轮询、作品管理与分享） |

```text
Web / Electron / 微信小程序
              │
         HTTP / SSE
              │
           Hono API
              ├── ModelSettingsService（三分类官方预设 / 自定义 API / 密钥加密 / IAM 签名）
              ├── AgentService（通用助手 / 技能 / 工具 / 记忆 / PPT / 合同对比）
              ├── SQLite（会话、项目、消息、任务、模型配置、长期记忆与用量日志）
              ├── 本地任务队列（图片、视频、下载、记忆提取）
              └── 进程内缓存（会话短期记忆、限流计数）
```

## 本地运行

### 独立桌面端

安装后直接打开应用，在左下角「模型设置」里配置模型。Electron 随应用启动独立的本地 Node 子进程，退出时关闭，无需另装 Node.js、数据库、队列服务或 Docker。安装包内含 Web、服务端、默认配置、技能、字体和平台相关生产依赖。应用只在回环地址上分配临时端口，代理给本地请求添加本次启动专用的凭证。

- 桌面数据位于 Electron `userData/data/`，数据库为 `agent.db`。macOS 默认位置为 `~/Library/Application Support/Lot Agent/data/`，Windows 为 `%APPDATA%\Lot Agent\data`。
- `userData/master-key.enc` 由系统安全存储保护。备份前完全退出应用，将密钥文件与数据目录一并备份。恢复密钥还需要原系统用户的密钥存储。
- 默认使用独立模式。仅显式选择远端时才连接其他服务。启动参数 `--local` 可切回本地。
- 本地文件和对话不会自动从旧服务器导入。升级前保留旧库、主密钥和原文件目录。不要删除旧数据卷。
- 云端模型、飞书、海报参考库等联网功能需要对应服务可用。仅本机可访问的链接无法用于外部分享或供云端抓取。

### 源码开发

使用支持 `node:sqlite` 的 Node.js（推荐 22.23.4 或 24 LTS）和 `pnpm@10.33.0`。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev:desktop
```

如需开发浏览器版，在仓库根目录运行以下命令并打开 [本地工作台](http://127.0.0.1:5173)。

```bash
pnpm --filter @lot-agent/core build
pnpm dev
```

`pnpm dev` 启动 core 增量构建、Hono API（默认 `127.0.0.1:3000`）和 Vite。后端启动会自动建库并应用 [SQLite 迁移](packages/server/src/db/migrations/index.ts)。[本地调度器](packages/server/src/jobs/local-queue.ts) 直接消费任务表。重启后按持久化回执恢复可续作的任务，未知写入需核实，避免重复付费。

浏览器版默认使用仓库根目录 `data/`，可通过 `LOT_DATA_DIR` 设置绝对路径。每个目录只能由一个后端打开。未提供 `SECRET_MASTER_KEY` 时会生成 `data/.master-key`，请和整个数据目录一起妥善备份。桌面版与浏览器版默认使用独立数据目录。

[.env.example](.env.example) 提供可选设置。使用源码版时，可通过 `.env` 配置模型回退凭据和私有模型地址白名单。打包桌面版不会读取开发目录的 `.env`。模型默认参数位于 [config/default.json](config/default.json)。PPT 缩略图可选安装 LibreOffice 和 `pdftoppm`，生成 `.pptx` 无需这两个程序。

### 可选容器部署

[docker-compose.yml](docker-compose.yml) 仅启动 server 和 web。运行 `docker compose up -d --build` 后可在本机访问 [Web 界面](http://127.0.0.1)。配置模板见 [deploy/.env.example](deploy/.env.example)。

## API 路由概览

完整挂载与中间件定义见 [`packages/server/src/index.ts`](packages/server/src/index.ts)：

| 路由前缀 | 说明 |
| --- | --- |
| `/health`、`/api/public/product`、`/api/public/shares`、`/api/public/feishu` | 健康检查、国际模式产品配置、公开图片分享页与飞书 OAuth 回调 |
| `/api/model-settings`、`/api/models` | 三分类模型提供商 CRUD、连接测试、4 场景默认绑定与当前可用模型目录 |
| `/api/agents`、`/api/conversations`、`/api/tasks` | Agent 目录、会话 / 项目、SSE 流式对话、图片/视频生成、桌面工具桥接与异步任务状态 |
| `/api/skills`、`/api/memory`、`/api/traces`、`/api/ratings` | 技能列表、用户记忆、执行追踪与反馈评分 |
| `/api/assets`、`/api/assets/shares`、`/api/uploads`、`/api/poster-library` | 用户作品与分享链接、附件上传与海报参考库 |
| `/api/feishu`、`/api/video-drafts`、`/api/platform`、`/api/publish` | 个人飞书机器人、小程序视频草稿与通用发布占位路由 |
| `/static/{assets,documents,uploads}` | 静态与带签名能力的生成物/文档/上传文件读取 |

## 构建与校验

```bash
pnpm typecheck                  # 构建 core 并对 core / server / web 运行严格类型检查
pnpm exec tsc --noEmit -p packages/desktop
pnpm check:line-width           # 检查相对 HEAD 变更文件的 TS/JS 代码行宽（<= 160 代码字符）
pnpm build                      # 全工作区 5 个包构建（core / server / web / desktop / miniprogram）
pnpm test                       # 运行 Vitest 单元测试套件
pnpm dist:desktop:mac           # 打包 macOS 桌面应用
pnpm dist:desktop:win           # 打包 Windows 桌面应用
```

## 扩展与规范

- **开发约定**：修改代码前请阅读 [AGENTS.md](AGENTS.md)（与 [CLAUDE.md](CLAUDE.md) 保持一致）。
- **技能与工具**：通用助手技能存放于 `skills/` 目录（遵循 `name` / `description` / `triggers` frontmatter）；交互式需要等待用户回复的工具必须声明 `endsTurn: true`。
- **数据库迁移**：所有库表变更必须以新增编号文件形式放入 `packages/server/src/db/migrations/` 并在 `index.ts` 注册，禁止修改已执行的历史迁移。
