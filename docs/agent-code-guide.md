# 架构与代码导航

Lot Agent 是单用户工作台。浏览器和 Electron 共用 Web 界面。Hono 服务在同一进程内处理对话、SQLite 访问和后台任务。常用功能从[文档目录](README.md)进入。

## 从入口追踪请求

| 入口 | 主要职责 |
| --- | --- |
| [Web 应用](../packages/web/src/App.tsx) → [应用外壳](../packages/web/src/shell/ProductShell.tsx) → [工作台](../packages/web/src/pages/Workspace.tsx) | 路由、会话、项目、当前模型和模式。通用助手处理文字和办公任务，图片、视频有独立创建入口 |
| [桌面主进程](../packages/desktop/src/main/index.ts) → [本地代理](../packages/desktop/src/main/local-server.ts) → [内置后端](../packages/desktop/src/main/backend.ts) | 分配回环端口、隔离启动凭证、管理子进程。窗口通过 [preload](../packages/desktop/src/preload/index.ts) 使用受限接口 |
| [服务启动](../packages/server/src/index.ts) → [AgentService](../packages/server/src/services/agent-service.ts) | 加载配置、打开数据库、初始化本地用户、注册中间件和路由、启动后台任务 |
| [core](../packages/core/src/index.ts) | Agent 循环、模型适配、上下文、技能、工具与存储接口。数据库与任务队列的具体实现放在 server |

## 一轮对话

1. [InputBox](../packages/web/src/components/InputBox.tsx) 收集消息和附件。[useChat](../packages/web/src/hooks/useChat.ts) 通过 [API 客户端](../packages/web/src/api/client.ts) 向 `POST /api/conversations/:id/messages` 发送请求。
2. [会话路由](../packages/server/src/routes/conversations.ts) 检查归属和运行租约。AgentService 解析附件、选择模型、组装当前请求可用的工具和上下文。
3. [Agent.run](../packages/core/src/agent/agent.ts) 与[上下文管理器](../packages/core/src/context/context-manager.ts) 管理推理和历史。[工具注册表](../packages/core/src/tools/registry.ts) 校验白名单与参数，[执行器](../packages/core/src/agent/tool-executor.ts) 记录工具调用和结果。
4. [消息仓储](../packages/server/src/services/message-repository.ts) 保存对话，[运行仓储](../packages/server/src/services/run-repository.ts) 保存步骤和终态。[SSE 适配器](../packages/server/src/services/sse-adapter.ts) 将事件发给 [chat-reducer](../packages/web/src/hooks/chat-reducer.ts) 和 [ChatPanel](../packages/web/src/components/ChatPanel.tsx)。
5. 交互工具等待用户回复时须声明 `endsTurn: true`。调整卡片时同步检查实时事件、持久化消息与重载后的展示。写入超时后先看[运行状态与恢复](react-runtime.md)。

## 按功能找代码

| 功能 | 入口与说明 |
| --- | --- |
| [模型设置](model-settings.md) | [设置窗口](../packages/web/src/components/ModelSettingsModal.tsx)、[服务端设置](../packages/server/src/model-settings/)、[可用模型目录](../packages/server/src/models/catalog.ts)、[模型工厂](../packages/server/src/models/provider-factory.ts) |
| [办公与附件](documents.md) | [技能加载](../packages/core/src/skills/loader.ts)、[技能文件](../skills/)、[文档工具](../packages/server/src/tools/)、[PPT 渲染](../packages/server/src/ppt/) |
| [图片与视频](media-generation.md) | [聊天生成工具](../packages/server/src/tools/generate-media.ts)、[生成任务](../packages/server/src/generation/run-job.ts)、[模型适配器](../packages/core/src/providers/)、[任务卡片](../packages/web/src/components/GenerationCard.tsx) |
| [桌面权限](desktop.md) | [工具会话](../packages/server/src/desktop/broker.ts)、[主进程审批](../packages/desktop/src/main/tool-approvals.ts)、[本地执行](../packages/desktop/src/main/local-tools.ts) |
| 界面和语言 | [主题样式](../packages/web/src/App.css)、[语言选择](../packages/web/src/i18n/locale.ts)、[翻译表](../packages/web/src/i18n/messages.ts)。中文为默认语言，`globle` 大于 0 时默认印尼语 |

## 配置与数据

- [服务端默认值](../packages/server/src/config.ts) 和[媒体默认值](../packages/server/src/generation/config.ts) 随代码构建。源码版的可选环境变量见 [.env.example](../.env.example)。可自行创建本地 `config/mcp-servers.json` 接入 MCP，仓库和安装包不分发本地命令配置。
- 源码版默认使用仓库根目录 `data/`，可用 `LOT_DATA_DIR` 指定绝对路径。桌面版使用 `userData/data/`，容器使用 `app_data` 卷。同一目录仅允许一个后端使用。备份见[单机部署](deployment.md)与[桌面客户端](desktop.md)。
- [数据库访问](../packages/server/src/db/database.ts) 基于 [SQLite](../packages/server/src/db/sqlite.ts)。新库从迁移 0121 开始。新增迁移在[迁移入口](../packages/server/src/db/migrations/index.ts) 注册，历史文件保持原样。写事务内避免网络请求。
- [本地队列](../packages/server/src/jobs/local-queue.ts) 从持久化任务中调度工作，[后台执行器](../packages/server/src/workers/index.ts) 负责处理。恢复时先检查已有回执，避免重复产生外部请求。

## 本地验证

使用 [package.json](../package.json) 指定的 pnpm 版本和支持 `node:sqlite` 的 Node.js。开发启动命令见[项目首页](../README.md)。

```sh
pnpm typecheck
pnpm exec tsc --noEmit -p packages/desktop
pnpm check:line-width
pnpm test
pnpm build
```

涉及界面时按功能运行 `pnpm check:agent-navigation:ui`、`pnpm check:desktop-tools:ui` 或 `pnpm check:desktop-updates:ui`。这些脚本使用本地浏览器和模拟数据，需要 Chrome 与 Playwright，可通过 `PLAYWRIGHT_MODULE` 指定模块位置。
