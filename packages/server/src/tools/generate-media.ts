import { createHash, randomUUID } from "node:crypto";
import type { Tool, ToolResult } from "@lot-agent/core";
import { GENERATION_QUEUE_FAILED } from "../generation/errors.js";
import { finalizeImageSettings, IMAGE_RATIOS, IMAGE_RESOLUTION_PIXELS } from "../generation/input.js";
import type { AgentService } from "../services/agent-service.js";
import { ModelSettingsError } from "../model-settings/service.js";
import { agentExtension } from "../services/agent-extensions.js";

const DEFAULT_IMAGE_MODEL = "gpt-image-1.5";
const DEFAULT_VIDEO_MODEL = "doubao-seedance-2-0";
const VIDEO_RATIOS = ["16:9", "9:16", "1:1"];
const VIDEO_RESOLUTIONS = ["480p", "720p", "1080p"];

/** A model may rephrase the prompt or change settings between attempts. Neither creates another paid slot. */
export function mediaSubmissionKey(userId: string, conversationId: string, sourceId: string, mediaType: string, slot: number) {
  return createHash("sha256").update(JSON.stringify([userId, conversationId, sourceId, mediaType, slot])).digest("hex");
}

function error(content: string, errorKind: ToolResult["errorKind"]): ToolResult {
  return { content, isError: true, errorKind };
}

export function createMediaGenerationTools(service: AgentService, publish: (id: string, type: string) => Promise<void>): Tool[] {
  return (["image", "video"] as const).map((mediaType): Tool => {
    const image = mediaType === "image";
    const type = `${mediaType}.generate`;
    return {
      name: `generate_${mediaType}`,
      effect: "write",
      description: `Generate ${image ? "one image (default 1.5K, 1:1)" : "one short video (default 720p, 5 seconds, 16:9)"} in this chat. ` +
        "Use only when the user explicitly asks to produce the media itself. This starts a paid background job. " +
        "Omit optional settings the user did not specify. After submission, tell the user to check the generation card. " +
        "Do not say the media is finished, invent a link, or repeat an accepted or uncertain submission.",
      parameters: {
        type: "object", additionalProperties: false, required: ["prompt"],
        properties: {
          prompt: { type: "string", minLength: 1, maxLength: 4000, description: "Instructions for the media model. Do not include private customer details." },
          outputIndex: { type: "integer", minimum: 1, maximum: 100,
            description: "For N approved outputs use 1..N, one call per output. Keep the same index for the same output even if settings change." },
          ratio: { type: "string", enum: image ? [...IMAGE_RATIOS] : VIDEO_RATIOS },
          resolution: { type: "string", enum: image ? Object.keys(IMAGE_RESOLUTION_PIXELS) : VIDEO_RESOLUTIONS },
          ...(!image ? { durationSec: { type: "integer", minimum: 4, maximum: 15 } } : {}),
        },
      },
      async execute(input, { userId, conversationId, runId, signal, mediaGrant }) {
        signal?.throwIfAborted();
        if (!userId || !conversationId || !runId) return error("此工具仅支持在已登录的对话中使用", "permission");
        const count = mediaGrant?.[mediaType];
        if (!mediaGrant?.sourceMessageId || !count || !Number.isSafeInteger(count) || count < 1 || count > 100) {
          return error("Media submission requires explicit user authorization.", "permission");
        }
        const conversation = await service.db.getConversation(conversationId);
        const validateMedia = agentExtension(conversation?.agent_id)?.validateChatMedia;
        if (!conversation || conversation.user_id !== userId || conversation.channel === "feishu" ||
          (conversation.agent_id !== "general" && !validateMedia)) {
          return error("当前对话无法使用生成工具", "permission");
        }
        const args = input as { prompt: string; ratio?: string; resolution?: string; durationSec?: number; outputIndex?: number };
        const outputIndex = args.outputIndex ?? 1;
        if (outputIndex > count) {
          return error("Only request separate copies when the user explicitly asked for that many.", "validation");
        }
        const prompt = args.prompt.trim();
        if (!prompt) return error("生成描述不能为空", "validation");
        const promptIssue = await validateMedia?.(userId, conversation.metadata, prompt);
        if (promptIssue) return error(promptIssue, "validation");

        let target;
        try {
          target = await service.modelSettings?.resolveModel(mediaType, undefined, image ? "image_default" : "video_default", true);
        } catch (err) {
          if (err instanceof ModelSettingsError) return error(err.message, "permission");
          throw err;
        }
        let model = target?.modelId;
        if (!model) {
          const catalog = await service.getUserModelCatalog(userId, await service.db.getUserApiKey(userId));
          const choices = catalog?.[mediaType] ?? [];
          const preferred = image ? [DEFAULT_IMAGE_MODEL, service.generationConfig.image.modelId] : [DEFAULT_VIDEO_MODEL];
          model = preferred.find(id => choices.some(item => item.id === id)) ?? choices[0]?.id;
        }
        if (!model) {
          return error(image ? "尚未配置图片模型，请在「模型设置」中配置后重试" : "尚未配置视频模型，请在「模型设置」中配置后重试", "permission");
        }

        const resolution = args.resolution ?? (image ? "1.5K" : "720p");
        const ratio = args.ratio ?? (image ? "1:1" : "16:9");
        const durationSec = args.durationSec ?? 5;
        const finalized = image ? finalizeImageSettings({ resolution, ratio, n: 1 }, model) : null;
        if (finalized?.error) return error(finalized.error, "validation");
        const settings = finalized?.settings ?? { resolution, ratio, durationSec, generate_audio: false };

        signal?.throwIfAborted();
        const taskId = randomUUID();
        const messageId = randomUUID();
        const chatSubmissionKey = mediaSubmissionKey(userId, conversationId, mediaGrant.sourceMessageId, mediaType, outputIndex);
        const metadata = {
          chatSubmissionKey, submissionTaskId: taskId, ...(target && { providerId: target.providerId }),
          kind: "generation", chatGeneration: true, mediaType, status: "generating", taskId, prompt, settings,
          supportsProgress: service.generationSupportsProgress[mediaType],
        };
        const job = {
          ...settings, prompt, modelId: model, conversationId, assistantMessageId: messageId, requireUserModelKey: true, chatGeneration: true,
          ...(target && { providerId: target.providerId }),
          ...(image ? { fresh: true } : {}),
        };
        const approval = mediaGrant.confirmed ? { sourceMessageId: mediaGrant.sourceMessageId, count } : undefined;
        const committed = await service.db.createChatGeneration({
          approval,
          taskId, messageId, conversationId, userId, runId, agentId: conversation.agent_id, type, model, job, metadata,
        }, signal);
        if (!committed) return error("对话已停止，未提交生成任务", "permission");
        if (committed !== true) {
          const { status, taskId: priorId } = committed;
          if (!priorId) return error("Check the existing generation card before retrying.", "unknown_outcome");
          if (["cancelled", "failed", "download_failed"].includes(status)) {
            return error(JSON.stringify({ status, taskId: priorId, mediaType }), "validation");
          }
          return { delivery: "receipt", content: JSON.stringify({ status: "existing", taskId: priorId, mediaType }) };
        }
        // COMMIT is the acceptance boundary. A later stream disconnect must not undo a queued task.
        try {
          await publish(taskId, type);
        } catch {
          if (await service.db.failUnpublishedChatGeneration(taskId, messageId, GENERATION_QUEUE_FAILED)) {
            return error(GENERATION_QUEUE_FAILED, "not_found");
          }
          return error("生成任务状态待确认，请查看对话中的生成卡片，勿重复提交", "unknown_outcome");
        }
        return { delivery: "receipt", content: JSON.stringify({ status: "queued", taskId, mediaType }) };
      },
    };
  });
}
