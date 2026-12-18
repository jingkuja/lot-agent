# 图片与视频

先在[模型设置](model-settings.md)中启用相应分类。左侧「创建图片」和「创建视频」可直接提交生成任务。通用助手也能根据明确的生成请求调用工具。只需要脚本、分镜或提示词时，请说明暂不生成媒体。

## 提交前

- **图片**。输入主体和用途，按需上传最多 5 张参考图。根据当前模型选择比例、清晰度、质量和张数。结果卡片可用于查看、下载或分享单图。
- **视频**。选择参考素材或首尾帧模式。参考模式最多支持 9 张图片、3 段视频和 3 段音频。具体组合、时长和尺寸以[输入组件](../packages/web/src/components/InputBox.tsx)与[服务端校验](../packages/server/src/generation/input.ts)为准。
- **素材可访问性**。本机回环地址无法供云端供应商下载。使用方舟素材库同步时核对对应凭据与开关。采用签名链接时，需要供应商可访问的地址。`PUBLIC_BASE_URL` 只指定地址，不会建立网络通道。不要直接公开整个个人工作台。

## 中断后如何处理

| 现象 | 处理方法 |
| --- | --- |
| 页面断开或客户端重启 | 重新打开原会话，先检查任务卡片。后台会根据已保存的图片回执或视频任务 ID 继续处理可恢复的任务 |
| 供应商生成成功，本地下载失败 | 在原卡片重试下载。仍有有效源地址时只重新下载，避免再次生成 |
| 部分结果缺失或提交状态未知 | 先核对已有结果、供应商记录和任务 ID。不要连续点击生成。聊天写入的核实流程见[运行恢复](react-runtime.md#终态查询与人工核实) |
| 分享链接在其他设备上打不开 | 确认链接仍有效且对方可访问对应主机。本机部署可直接下载文件后再传递 |

取消只能停止仍可中断的工作。已发出的请求可能继续执行并产生费用。

## 代码与接口

- [会话路由](../packages/server/src/routes/conversations.ts)中的 `POST /api/conversations/:id/generations` 处理直接提交。图片请求可附带 `requestId`，由 16 至 64 个字母、数字或连字符组成。连接中断时使用原 ID 查询 `GET /api/conversations/:id/generations/submissions/:requestId`。
- [聊天路由判断](../packages/server/src/services/chat-media-routing.ts)与[生成工具](../packages/server/src/tools/generate-media.ts)处理对话中的 `generate_image` 和 `generate_video`。同一授权下按输出序号区分任务，防止重复提交。
- [本地队列](../packages/server/src/jobs/local-queue.ts)调度[生成执行器](../packages/server/src/generation/run-job.ts)。排查重启问题时检查[图片回执](../packages/server/src/generation/image-receipts.ts)、供应商任务 ID 和本地文件是否一致。
- `POST /api/conversations/:id/generations/:messageId/redownload` 仅接受有源地址且处于 `download_failed` 的生成记录。后处理另见[白底校正](../packages/server/src/generation/white-background.ts)、[海报渲染](../packages/server/src/generation/poster-render.ts)与[导出](../packages/server/src/generation/image-export.ts)。
