# 文档与演示文稿

在「新建聊天」中上传材料，说明交付格式、目标读者和需要保留的内容。通用助手按任务使用以下三个内置技能。

| 技能 | 请求示例 | 交付方式 |
| --- | --- | --- |
| [文档生成](../skills/doc-generation.md) | 将这份会议纪要整理成 Word，按负责人列出行动项 | `generate_document` 将 Markdown 正文导出为 DOCX、PDF、Markdown 或 HTML |
| [PPT 制作](../skills/ppt-authoring.md) | 根据附件做一份 8 页汇报，先给我大纲 | `propose_outline` 展示大纲，确认后通过 `generate_ppt` 导出 PPTX |
| [合同对比](../skills/contract-comparison.md) | A 是旧版，B 是新版。逐条列出付款期限和主体变更，导出 PDF | 先确认新旧版本，再比较正文并按要求生成报告 |

## 附件和提取范围

[上传接口](../packages/server/src/routes/uploads.ts)按文件类型和大小校验，单文件上限为 150 MiB。[附件解析](../packages/server/src/services/attachment-extractor.ts)会提取 PDF、DOCX、Excel、PPTX 以及纯文本类文件的正文。普通图片作为视觉内容传给模型。使用云端模型前请确认有权发送材料。

文件大小和模型能读到的文字量是两个限制。单份文档提取文本上限为 30,000 字符。长合同建议分章节提供，保留条款编号并明确两版的对应关系。扫描件如果无法提取文字，先提供带文本层的版本。遇到附件缺失、解析失败或截断提示，应补齐材料后再核对差异。

## PPT 制作与预览

1. 说明主题、受众、页数和素材用途。在[大纲卡片](../packages/web/src/components/OutlineCard.tsx)核对内容，再确认生成。作为模板或背景上传的素材由渲染流程读取，正文解析只提供引用。
2. [确认流程](../packages/server/src/services/ppt-confirmation.ts)校验本次确认的内容，[生成工具](../packages/server/src/tools/ppt-tool.ts)调用[渲染器](../packages/server/src/ppt/renderer.ts)生成文件。通过[结果卡片](../packages/web/src/components/PptArtifactCard.tsx)查看、编辑或下载。
3. 若文件可下载但没有缩略图，检查 LibreOffice 和 `pdftoppm`。源码版可在环境中设置 `PPT_SOFFICE_PATH` 和 `PPT_PDFTOPPM_PATH`。设置 `PPT_PREVIEW=0` 可跳过预览转换，仍可导出 PPTX。

## 开发验证

`skills/` 中的 Markdown 文件提供技能说明和触发词，工具权限由服务端控制。修改技能后重启后端，在 `GET /api/skills` 检查列表，再验证实际对话与下载。文档导出代码见[文档工具](../packages/server/src/tools/doc-tool.ts)与[格式生成器](../packages/server/src/tools/doc-generator.ts)。

```sh
pnpm --filter @lot-agent/core build
pnpm exec vitest run packages/server/src/tools packages/server/src/ppt packages/server/src/services/attachment-extractor
```
