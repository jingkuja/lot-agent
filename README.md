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

启动时系统自动初始化唯一本地用户，无需登录鉴权；所有 API Key 与可选火山引擎 IAM 凭据经 AES-256-GCM 加密后持久化到 PostgreSQL（由 `SECRET_MASTER_KEY` 保护）。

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
| [`@lot-agent/core`](packages/core) | Agent 循环、LLM 提供器（OpenAI / Responses / Anthropic / Gemini / Retry）、图片与视频适配器、工具契约、技能加载与上下文/记忆抽象（不依赖 `pg` 或 `ioredis`） |
| [`@lot-agent/server`](packages/server) | Hono HTTP API、本地用户上下文注入、三分类 `model-settings`、火山方舟 IAM 签名、PostgreSQL 仓储、文件生成、飞书与 BullMQ Worker |
| [`@lot-agent/web`](packages/web) | React 19 / Vite 个人助理工作台、三分类模型设置弹窗、悬浮胶囊输入与交互卡片 |
| [`@lot-agent/desktop`](packages/desktop) | Electron 客户端（复用 Web 前端），提供本地代理、下载、通知、凭据存储与本地工作目录授权 |
| [`@lot-agent/miniprogram`](packages/miniprogram) | 微信小程序原生端（图片 / 视频创作、轮询、作品管理与分享） |

```text
Web / Electron / 微信小程序
              │
         HTTP / SSE
              │
           Hono API
              ├── ModelSettingsService（三分类官方预设 / 自定义 API / 密钥加密 / IAM 签名）
              ├── AgentService（通用助手 / 技能 / 工具 / 记忆 / PPT / 合同对比）
              ├── PostgreSQL（会话、项目、消息、任务、模型配置与本地用量日志）
              └── Redis + BullMQ
                        └── Worker（图片 / 视频生成、文档导出、记忆提取）
```

> 说明：生成的媒体、文档与上传文件默认保存在本地 `data/` 目录。服务启动时会自动执行 [packages/server/src/db/migrations](packages/server/src/db/migrations) 中的版本化迁移（当前最新为 `0118-prune-audio-portrait-model-settings.ts`）。`docker-compose.yml` 中的 PostgreSQL 保留 `pgvector/pgvector:pg16` 镜像，仅用于兼容空库首次启动时顺序重放历史迁移 `0026`。

## 本地开发与部署

### 1. 环境准备与依赖安装

本地开发建议使用 Node.js 22，仓库已在 [`package.json`](package.json) 锁定 `pnpm@10.33.0`，并需要 PostgreSQL 与 Redis：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @lot-agent/core build
cp .env.example .env
```

可使用 Docker 快速启动本地数据库与 Redis：

```bash
docker run -d --name lot-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=lot -p 127.0.0.1:5432:5432 pgvector/pgvector:pg16
docker run -d --name lot-redis -p 127.0.0.1:6379:6379 redis:7
```

### 2. 配置环境变量

编辑 `.env`（完整模板见 [`.env.example`](.env.example)，Docker 部署模板见 [`deploy/.env.example`](deploy/.env.example)），核心基础变量如下：

```dotenv
PG_HOST=localhost
PG_PORT=5432
PG_USER=postgres
PG_PASSWORD=postgres
PG_DATABASE=lot
REDIS_URL=redis://localhost:6379
REDIS_PASSWORD=

# 用于加密数据库中的模型 API Key、IAM 凭据、飞书密钥与签名临时链接
SECRET_MASTER_KEY=your-64-hex-secret-key

PORT=3000
CORS_ORIGIN=http://localhost:5173
PUBLIC_BASE_URL=
```

可使用 `openssl rand -hex 32` 生成 `SECRET_MASTER_KEY`。模型 API Key 推荐直接在应用左下角 **模型设置** 界面配置并加密存库；未在界面配置时，系统会自动回退读取 `.env` 中的厂商密钥环境变量（如 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`MOONSHOT_API_KEY`、`DASHSCOPE_API_KEY`、`ARK_API_KEY`、`IMAGE_GEN_API_KEY`、`VIDEO_GEN_API_KEY`）。

非秘密的模型默认参数与 Agent 提示词位于 [`config/default.json`](config/default.json)；MCP 服务列表位于 [`config/mcp-servers.json`](config/mcp-servers.json)。如需生成 PPT 页面缩略图，可安装 LibreOffice 与 `pdftoppm` 并配置 `PPT_SOFFICE_PATH` / `PPT_PDFTOPPM_PATH`（未安装时仍可正常导出 `.pptx`）。

### 3. 启动开发环境

首次初始化空库建议先启动服务端完成迁移：

```bash
pnpm dev:server
```

迁移完成后，在根目录启动全栈开发进程：

```bash
pnpm dev
```

`pnpm dev` 会并行启动 4 个进程：

| 进程 | 用途 |
| --- | --- |
| `core` | 监听并增量构建 `@lot-agent/core` |
| `server` | Hono HTTP API（默认 `:3000`） |
| `worker` | BullMQ 异步任务消费者（图片 / 视频生成等） |
| `web` | Vite 开发服务器（默认 `:5173`，自动代理 `/api` 与 `/static`） |

访问 [http://localhost:5173](http://localhost:5173) 即可使用，服务端健康检查地址为 `/health`。也可按需单独启动桌面端：

```bash
pnpm dev:desktop
```

### 4. Docker Compose 部署

容器编排模板位于 [`docker-compose.yml`](docker-compose.yml)，环境变量模板位于 [`deploy/.env.example`](deploy/.env.example)（复制为 `.env` 并填好 `PG_PASSWORD`、`REDIS_PASSWORD` 与 `SECRET_MASTER_KEY` 后使用 `docker compose up -d` 启动 `postgres`、`redis`、`server`、`worker` 与 `web`）。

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
