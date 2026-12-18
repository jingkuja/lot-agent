# ReAct 运行状态与恢复

## 执行边界

`AgentService` 负责租约、消息和运行记录。`Agent.run` 组织推理、并行读取和终态判断。视频快捷提交与 PPT 确认可以直接构造调用。三条路径都使用 [ToolExecutor](../packages/core/src/agent/tool-executor.ts) 和 `ToolRegistry.prepare`，先核对白名单和参数，再登记意图并执行。SQLite 实现在 server。

- `RunBudget` 共享推理、上下文压缩、模型传输重试的次数与已知 usage；畸形工具调用仅由 Agent 做生成修复，provider 只重试传输故障。
- `ExecutionJournal.start` 必须成功后才能执行工具；`finish` 必须保存结果后才能向上层交付工具结果。没有日志能力的独立 core 使用者仍可运行，但不具备跨请求恢复保证。
- `RunRepository` 使用 SQLite 基线的 `agent_runs / agent_steps`。运行保存原始任务、来源消息和终态；步骤保存输入、工具类别、结果和稳定的 operation ID。相同运行、轮次、call ID 重入时返回已有结果。
- 写操作启动后丢失结果视为 `unknown_outcome`。同一用户、会话、工具及规范化参数匹配到未知写结果时，不自动重复执行。实际外部副作用无法由数据库日志保证 exactly-once；未知结果必须核实。
- [会话路由](../packages/server/src/routes/conversations.ts)的聊天流每 20 秒续租，30 分钟未续租可被接管。这个恢复窗口与单轮推理时限独立。工具启动和消息写入验证租约。新请求接管失效租约后，将旧运行的在途写步骤标为结果未知，读取步骤标为失败。

[运行仓储](../packages/server/src/services/run-repository.ts)将等待 SQLite、执行语句和提交纳入同一截止时间。写操作完成后若无法确认结果，应先核实外部记录。

### 付费生成与重生成

- `mediaPermission` 只根据用户指令授予类型和份数。附条件的请求等待明确确认，普通编辑继续等待。未受理时可以缩减数量，增量、更换类型或部分受理后改量须重新发起请求。消息与等待状态同写，准备失败保留等待状态。
- `generate_image` 与 `generate_video` 按用户、会话、原授权消息、类型和 `outputIndex` 生成业务键。改写提示词或设置不会增加份数。插入新回执才在同一事务中累计受理数并创建任务。全部受理后清除等待状态，重复确认不再发布。
- 聊天视频不复用其它任务的缓存。首次提交前由 `claimChatVideoSubmission` 将供应商任务 ID 从 NULL 改为空串。重启后有 ID 则继续轮询，只有领取记录时提示核实，禁止再次发起付费请求。
- `regenerateFrom` 只接受最后一条用户消息。服务端保留原 ID，授权不得超过原消息，已提交或待核实的写操作、生成回执会阻止重放和旧接口删除。替代结果以 `replacementRunId` 隔离，失败记录在界面可见且不进入模型历史。成功时原子替换旧回复并清理摘要。
- Gemini 仅在收到明确的 `STOP` 后交付缓存的工具调用。缺少终态、出现冲突终态或截断时保留已知用量，禁止执行写工具。

## 取消、错误与工具声明

`Tool.effect` 为 `read / write / interaction`，与 `retrySafe`、`cacheable`、`parallelSafe` 分离。未声明效果且没有安全读取标记的工具保守视为写操作。新增工具须明确审查这些属性；不能因为可重试就自动启用缓存或并行。

业务封装使用 `classifyToolFailure`，保留嵌套网络异常的含义。写操作发生网络、超时、取消或未分类异常时停止本轮并要求核实。输入校验、无权限、资源不存在属于确定失败，不应伪装成已提交。

取消信号从运行、工具传到业务服务及模型调用；生成返回后、提交产物前再次检查取消。已经提交的操作不会因为取消而回滚，数据库/远端不接受取消时仍按未知结果处理。海报、视频继续使用已有任务队列及查询机制。

`web_search / web_fetch` 允许同批独立调用并发，受 `maxParallelTools` 约束。写操作默认串行。

## 上下文与预算

历史裁剪前扣除系统消息、检索、工具 schema、实际输出预留及消息开销。图片使用视觉内容的估计值，未知尺寸预留 4096 tokens，不按 base64 传输长度计量；这仍是估计，模型上下文安全余量继续保留。

滚动摘要携带覆盖历史的 SHA-256 指纹。仅在需要新摘要时查询工具模型配置。按摘要窗口、系统提示、上次摘要和适配器的 `effectiveMaxTokens` 估算分块。摘要含重试共用独立次数上限，至少留一次主推理。配置或压缩失败、额度不足时裁剪历史，取消直接退出。全部块成功后才缓存新摘要。视频直达跳过历史，其他请求只在本轮复用完全相同的附件解析结果。

推理与摘要模型各自使用对应的价格。每次模型尝试的已知用量由 `RunBudget` 报告一次。[RunUsage](../packages/server/src/billing/run-usage.ts) 按运行 ID 和尝试序号生成计量幂等键，向运行记录和追踪提供同一份汇总。记录包含用途、模型和已知供应商，不包含密钥。恢复上下文单独占用检索预算，优先提供未知写入，排除已删除的成功操作、查询和交互历史。

取消时最多等 80 毫秒让模型流报告已知用量。`done` 反映发送时的统计。超过窗口才到达的用量由进程按尝试 ID 去重计量，`RunRepository.reconcileUsage` 用累计快照同步回填 run 和 trace。进程退出后无法继续接收迟到事件。

可在 [服务端配置](../packages/server/src/config.ts) 的 `agent` 中设置以下参数。

| 参数 | 默认值 | 范围 |
| --- | --- | --- |
| `maxIterations` | 20 | ReAct 迭代 |
| `maxToolCalls` | 100 | 工具调用 |
| `maxParallelTools` | 4 | 每批并发 |
| `maxLlmAttempts` | 60 | 推理、压缩、传输重试共享 |
| `context.maxCompressionAttempts` | 4 | 每轮摘要调用与重试合计，0 禁用新摘要 |
| `maxTotalTokens` | 1,000,000 | 上述模型调用的已知 usage |
| `maxNoProgressRounds` | 3 | 重复出现相同结果或循环序列，停止前提示重规划 |
| `maxRunTimeMs` | 360,000 | 包括请求准备的总时限（6 分钟） |
| `maxCost` | 不设 | 可选，按已知 usage 与所选模型价格估算，单位元 |

token / 费用预算在下一次模型尝试前检查；供应商未返回 usage 的请求不能精确估价，单次请求也可能跨过阈值。次数与总时限仍生效。这些预算覆盖 ReAct 推理与压缩，图片和视频的供应商费用需另行核对。

## 终态、查询与人工核实

终态包括 `completed / awaiting_input / failed / cancelled / timed_out / budget_exhausted / unknown_outcome / empty_response / stalled`，保存在运行记录及最终消息 metadata，SSE 同步传给前端。收到 `done` 后展示终态；收到落库和租约释放后的 `stream_end` 才解除发送锁。

`ToolResult.delivery` 为 `artifact` 或 `receipt` 时表示用户已获得产物或任务回执。只读后空答或交付后还有失败而未作说明，不能标记完成。成功的交互工具以 `awaiting_input` 交回控制权。用户消息落库后，`stream_end.userMessageId` 即使在准备失败时也会返回，便于 Web 绑定重试。

会话详情的 `hasPendingOperations` 驱动会话级核实入口。缺失或正在替换的来源只向模型提供待核实操作 ID、工具名和状态，不提供请求及结果正文。审计记录保留供会话所有者核实。

`GET /api/conversations/:id/runs` 返回当前用户的运行及步骤，优先显示待核实记录。`POST /api/conversations/:id/operations/:operationId/verify` 接受 `{"outcome":"succeeded"}` 或 `{"outcome":"failed"}`：

- 仅会话所有者可以在会话空闲时核实结果未知的步骤。
- 前端“核实操作结果”要求用户先检查业务记录/生成结果，再声明已完成或未执行。
- 核实不会执行工具，原始结果作为 `previousResult` 保留；声明未执行后，后续新请求才可再次尝试。
- 此接口不注册为 Agent 工具，模型不能自行解除未知写保护。

模型尝试从请求开始记录 span，覆盖首 token 等待、纯工具调用、压缩、失败尝试；缓存命中单独记录。模型尝试 span 记录执行元数据；运行表保存用户请求、工具输入和结果，不额外写入模型凭证。

## 验证

先构建 core 再运行依赖它的服务端测试。服务启动时迁移器从 SQLite 基线 0121 开始。不应手改旧迁移或在运行中的服务上单独跳过迁移部署代码。

```sh
pnpm --filter @lot-agent/core build
pnpm exec vitest run packages/core/src/agent packages/core/src/context packages/core/src/tools packages/core/src/llm packages/server/src/services
pnpm exec vitest run packages/server/src/routes/conversations-run-lease.test.ts packages/server/src/routes/conversations-regenerate.test.ts
```

数据库集成测试默认在独立 SQLite 数据库中运行，覆盖崩溃恢复、同操作重入、用户与租约隔离、日志锁超时、付费防重、人工核实、重生成和摘要失效。

## 长期回归与外部验收

| 场景 | 必须保持的行为 |
| --- | --- |
| 未授权工具及非法嵌套输入 | 执行前检查白名单和完整 schema；不通过缓存泄漏数据，交互卡片可处理历史异常输入 |
| 取消、超时及网络失败 | 写操作不盲目重试，未知副作用可核实；响应 body 有取消与字节上限，连接固定已校验 DNS 地址 |
| 模型截断及透明重试 | 缺少合法终态不执行工具；已经输出文字或 thinking 后不把新 attempt 拼接成同一答案 |
| 准备、压缩及保存失败 | 有明确运行终态；压缩使用配置的 compressor，消息/trace 失败不跳过已知 usage 记录 |
| 大参数与并行工具 | 请求不突破上下文/调用/并发预算；同批可缓存请求进行中去重，各 call ID 对应自己的结果和 span |
| 插件与产物 | 同步 throw 也清理定时器；MCP 传递取消，命令清理进程树；文档/PPT 提交前检查取消并清理本次未提交文件 |

真实供应商、MCP 取消和 Windows 进程树需要在对应环境验证。取消信号无法撤销已提交的远端操作。
