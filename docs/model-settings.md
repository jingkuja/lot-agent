# 模型设置

左下角打开「模型设置」。只使用对话和文档时，先配一个支持工具调用的语言模型即可。需要识别图片时，确认所选模型支持视觉输入。

## 添加和使用模型

1. 选择 LLM、图片或视频分类。选用[内置预设](../packages/server/src/model-settings/presets.ts)，或添加自定义 API。
2. 填写对应服务的 API 地址和密钥。协议必须与服务端实际接口一致。例如兼容 Chat Completions 的服务选 `openai-chat`，使用 Responses 的服务选 `openai-responses`。
3. 检查模型 ID 和启用状态。可沿用适配器默认列表，也可以维护自定义列表。点击「测试连接」，确认通过后保存。
4. 在「默认场景模型」中选择提供商和模型。打开新会话验证一次实际请求。测试连接通过后，具体模型仍可能受权限、参数或额度限制。

| 场景 | 用途 | 可用协议 |
| --- | --- | --- |
| `llm_default` | 常规对话、工具调用 | `openai-chat`、`openai-responses`、`anthropic-messages`、`gemini` |
| `llm_utility` | 标题、上下文摘要等辅助请求 | 同上 |
| `image_default` | 创建图片 | `openai-images`、`volcengine-seedream` |
| `video_default` | 创建视频 | `volcengine-seedance`、`openai-video` |

会话可以保留之前选定的模型。同名模型需同时核对提供商。停用或删除提供商前先切换默认场景，已有会话若提示模型不可用，重新选择可用模型后再发送。

## 配置和排查

- **看不到模型**。检查提供商、模型是否都已启用，分类和协议是否匹配，密钥是否已配置。`GET /api/models` 返回当前可用目录。
- **连接失败**。核对地址是否需要版本前缀，如 `/v1`。使用本地模型时优先通过 `MODEL_ALLOWED_PRIVATE_HOSTS` 单独允许可信主机。容器内的回环地址指向容器自身。
- **环境变量没有生效**。源码版可使用[环境变量模板](../.env.example)中的预设凭据作为回退。优先检查界面已保存的配置。图片使用 `OPENAI_IMAGE_BASE_URL` 和 `IMAGE_GEN_API_KEY`，Seedance 使用 `SEEDANCE_BASE_URL` 和 `VIDEO_GEN_API_KEY`，后者未配置时回退到 `ARK_API_KEY`。改动环境变量后重启后端。桌面内置服务不读取开发目录的 `.env`。
- **恢复后无法解密**。保留现有数据库，找回配套的原始主密钥。源码版自动生成的密钥位于数据目录的 `.master-key`，手工指定的 `SECRET_MASTER_KEY` 要另行备份。桌面版见[密钥与数据](desktop.md#架构)。

密钥由[服务端](../packages/server/src/auth/secret-box.ts)加密后保存。请勿在截图、日志或问题报告中附上密钥、认证请求头或完整配置文件。

## 开发入口

[设置路由](../packages/server/src/model-settings/routes.ts) 挂载在 `/api/model-settings`。`GET /` 读取设置，`POST /providers` 新建，`PUT` 或 `DELETE /providers/:id` 修改或删除，`PUT /defaults` 保存场景绑定。草稿测试用 `POST /test`，已保存配置用 `POST /providers/:id/test`。

新增协议时一起检查[类型与校验](../packages/server/src/model-settings/types.ts)、[配置解析](../packages/server/src/model-settings/service.ts)、[前端编辑器](../packages/web/src/components/model-settings/)和对应适配器。验证时覆盖同名模型、失效绑定、私网地址和返回值脱敏。
