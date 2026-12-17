import type {
  PosterExportRatio, PosterFields, PosterLayout, PosterPreviewScene, PosterStyle, PosterTemplate,
} from "@lot-agent/core/poster";
import type {
  ComposeLayout, ExportPreset, GenerationComposite, GenerationRedo, PosterLibraryImage, PosterReference, SetRedoRequest,
} from "../lib/image-settings.js";
import type { CatalogModel } from "../lib/model-filter.js";
export type { CatalogModel };

export type ModelCategory = "llm" | "image" | "video";
export type LlmProtocol = "openai-chat" | "openai-responses" | "anthropic-messages" | "gemini";
export type ImageProtocol = "openai-images" | "volcengine-seedream";
export type VideoProtocol = "volcengine-seedance" | "openai-video";
export type ModelProtocol = LlmProtocol | ImageProtocol | VideoProtocol;
export type RetryPolicy = "default" | "none" | "conservative";
export type ModelDefaultScene =
  | "llm_default"
  | "llm_utility"
  | "image_default"
  | "video_default";

export interface ProviderModelEntry {
  id: string;
  label?: string;
  enabled: boolean;
  role?: "chat" | "image" | "video";
  protocolOverride?: ModelProtocol;
}

export interface ProviderSettings {
  customHeaders?: Record<string, string>;
  geminiApiVersion?: "v1" | "v1beta";
  openaiEditMode?: "multipart" | "json";
  volcAssetEnabled?: boolean;
  volcProjectName?: string;
  volcAssetHost?: string;
}

export interface PublicModelProvider {
  id: string;
  category: ModelCategory;
  kind: "preset" | "custom";
  presetId: string | null;
  displayName: string;
  protocol: ModelProtocol;
  baseUrl: string;
  hasApiKey: boolean;
  maskedApiKey: string;
  hasAccessKey: boolean;
  maskedAccessKey: string;
  hasSecretKey: boolean;
  maskedSecretKey: string;
  retryPolicy: RetryPolicy;
  models: ProviderModelEntry[];
  settings: ProviderSettings;
  enabled: boolean;
  sortOrder: number;
  usingEnvKey?: boolean;
  updatedAt?: string;
}

export interface PresetDefinition {
  id: string;
  category: ModelCategory;
  displayName: string;
  description: string;
  protocol: ModelProtocol;
  supportedProtocols: readonly ModelProtocol[];
  defaultBaseUrl: string;
  baseUrlEnv?: string;
  apiKeyEnv?: string;
  defaultModels: ProviderModelEntry[];
  supportsVolcAssets?: boolean;
}

export interface ModelSettingsSnapshot {
  presets: PresetDefinition[];
  providers: PublicModelProvider[];
  defaults: Record<ModelDefaultScene, { providerId: string | null; modelId: string }>;
}

export interface CreateProviderPayload {
  id: string;
  category: ModelCategory;
  displayName: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey?: string;
  accessKey?: string;
  secretKey?: string;
  retryPolicy?: RetryPolicy;
  models?: ProviderModelEntry[];
  settings?: ProviderSettings;
  enabled?: boolean;
}

export interface UpsertProviderPayload {
  category?: ModelCategory;
  displayName?: string;
  protocol?: ModelProtocol;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  accessKey?: string;
  secretKey?: string;
  clearExtraSecrets?: boolean;
  retryPolicy?: RetryPolicy;
  models?: ProviderModelEntry[];
  settings?: ProviderSettings;
  enabled?: boolean;
}

export interface TestProviderPayload {
  providerId?: string;
  category?: ModelCategory;
  protocol?: ModelProtocol;
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
  settings?: ProviderSettings;
}

export interface TestProviderResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface VideoPublication { copy: string; tags: string; }

export interface PosterPreviewEdit {
  fields: PosterFields;
  template: PosterTemplate;
  style: PosterStyle;
  titleLines?: string[];
  manualTitleLines?: boolean;
}
export type PosterPreviewResult = PosterPreviewScene | Blob;
export type PreviewPosterHandler = (messageId: string, index: number, edit: PosterPreviewEdit, signal: AbortSignal) => Promise<PosterPreviewResult>;
export type ExportPosterOptions = PosterPreviewEdit & { scale?: 1 | 2; ratio?: PosterExportRatio };
export type RestorePosterHandler = (messageId: string, index: number, versionIndex: number) => Promise<string | undefined>;
export type ExportPosterHandler = (messageId: string, index: number, options: ExportPosterOptions) => Promise<string | undefined>;

export interface ChatTurnOptions {
  modelId?: string;
  providerId?: string;
  regenerateFrom?: string;
}

export interface ConversationProject { id: string; name: string; }

export interface Conversation {
  channel?: "feishu" | null;
  project_id?: string | null;
  id: string;
  title: string;
  agent_id: string;
  model?: string | null;
  provider?: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface StoredMessage {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  tool_calls: string | null;
  tool_call_id: string | null;
  rating?: number | null;
  metadata?: string | Record<string, unknown> | null;
  created_at: string;
}

export interface Rating {
  id: string;
  message_id: string;
  rating: number;
  feedback: string | null;
}

export interface AgentEvent {
  type: "text" | "thinking" | "tool_call" | "tool_result" | "done" | "error" | "stream_end" | "artifact" | "title";
  /** Stable source ID on stream_end, including failures after the user message was saved. */
  userMessageId?: string;
  id?: string;
  /** tool_result variant: id of the tool_call this result answers. */
  toolCallId?: string;
  content?: string;
  name?: string;
  input?: unknown;
  output?: string;
  isError?: boolean;
  status?: import("@lot-agent/core").RunStatus;
  errorKind?: import("@lot-agent/core").ToolErrorKind;
  transportClosed?: boolean;
  iterations?: number;
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  message?: string;
  // artifact variant
  assetId?: string;
  url?: string;
  mediaType?: string;
  // title variant
  title?: string;
}

export interface Agent {
  id: string;
  name: string;
  type: string;
  description: string;
  defaultModelId: string;
  toolNames: string[];
  inputSchema?: unknown;
  category?: string;
  installed?: boolean;
  sortOrder?: number | null;
}

export interface TaskStatus {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  output?: {
    assetIds?: string[];
    assets?: { url: string; mime: string; durationSec?: number }[];
    url?: string;
    /** Vendor generation succeeded but the server-side download of the media
     * failed; `sourceUrl` is the vendor url to retry the download from. */
    downloadFailed?: boolean;
    sourceUrl?: string;
    [key: string]: unknown;
  };
  error?: string;
}

export interface AssetMeta {
  id: string;
  url: string;
  filename: string;
  mediaType: string;
  size: number;
  created_at: string;
}

export interface ManagedUpload {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
  createdAt: string;
}

export interface GeneratedImageItem {
  id: string;
  url: string;
  mime: string;
  createdAt: string;
  cursorTime: string;
}

export type AttachmentSlot =
  | "ppt_template" | "ppt_background" | "content" | "contract_old" | "contract_new"
  | "video_reference_image" | "video_reference_video" | "video_reference_audio"
  | "video_first_frame" | "video_last_frame";

/** 输入框选中的文件 + 它在消息里的角色（PPT 模版 / 内容素材 / 新旧合同）。 */
export interface PickedFile {
  file: File;
  slot?: AttachmentSlot;
}

export interface UploadedAttachment {
  assetId: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
  kind: "image" | "doc";
  slot?: AttachmentSlot;
}

export interface ImageInputContext {
  scene?: string;
  realText?: boolean;
  references: { url: string; kind: "poster" | "output" | "upload" }[];
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────
const BASE = "/api";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details: Record<string, unknown> = {},
    /** How long the server asked to wait, from `Retry-After`. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { headers: callerHeaders, ...restInit } = init ?? {};
  const res = await fetch(`${BASE}${path}`, {
    ...restInit,
    headers: {
      ...(restInit.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(callerHeaders as Record<string, string> | undefined),
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const retryAfter = Number(res.headers.get("Retry-After"));
    const message = typeof err.error === "object" ? err.error?.message ?? res.statusText : err.error ?? res.statusText;
    throw new ApiClientError(message, res.status, err.error?.code ?? err.code, err, retryAfter > 0 ? retryAfter * 1000 : undefined);
  }
  return res.json();
}

export interface AgentRunRecord {
  id: string;
  status: string;
  steps: Array<{ id: string; tool_name: string; status: string; input: unknown; result?: { content?: string } }>;
}

async function postBinary(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiClientError(typeof err.error === "string" ? err.error : res.statusText, res.status, err.code, err);
  }
  return res;
}

export const api = {
  imageShare: (url: string, signal?: AbortSignal) =>
    request<{ token: string | null }>(`/assets/shares?${new URLSearchParams({ url })}`, { signal }),
  createImageShare: (url: string) => request<{ token: string }>("/assets/shares", {
    method: "POST", body: JSON.stringify({ url }),
  }),
  revokeImageShare: (token: string) => request<{ ok: boolean }>(`/assets/shares/${encodeURIComponent(token)}`, { method: "DELETE" }),
  getAgentRuns: (conversationId: string) => request<{ runs: AgentRunRecord[] }>(`/conversations/${encodeURIComponent(conversationId)}/runs`),
  verifyAgentOperation: (conversationId: string, operationId: string, outcome: "succeeded" | "failed") =>
    request<{ ok: boolean }>(`/conversations/${encodeURIComponent(conversationId)}/operations/${encodeURIComponent(operationId)}/verify`, {
      method: "POST", body: JSON.stringify({ outcome }),
    }),
  getFileLinks: (urls: string[]) => request<{ links: Record<string, string> }>("/assets/links", {
    method: "POST", body: JSON.stringify({ urls }),
  }),
  getProductLinks: (signal?: AbortSignal) => request<{
    webUrl: string; globle?: number; showCompliance?: boolean; [flag: string]: unknown;
  }>("/public/product", { signal }),

  // ── Models (locally configured catalog & settings) ───────────────────────────
  listModels: () =>
    request<{
      llm: CatalogModel[];
      image: CatalogModel[];
      video: CatalogModel[];
      audio?: CatalogModel[];
      defaults?: ModelSettingsSnapshot["defaults"];
    }>("/models"),

  getModelSettings: () => request<ModelSettingsSnapshot>("/model-settings"),

  createModelProvider: (body: CreateProviderPayload) =>
    request<{ provider: PublicModelProvider }>("/model-settings/providers", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  upsertModelProvider: (id: string, body: UpsertProviderPayload) =>
    request<{ provider: PublicModelProvider }>(`/model-settings/providers/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  deleteModelProvider: (id: string) =>
    request<{ deleted: boolean }>(`/model-settings/providers/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  updateModelDefaults: (
    defaults: Partial<Record<ModelDefaultScene, { providerId: string | null; modelId: string }>>,
  ) =>
    request<{ defaults: ModelSettingsSnapshot["defaults"] }>("/model-settings/defaults", {
      method: "PUT",
      body: JSON.stringify({ defaults }),
    }),

  testModelProvider: (body: TestProviderPayload, providerId?: string) =>
    request<TestProviderResult>(
      providerId ? `/model-settings/providers/${encodeURIComponent(providerId)}/test` : "/model-settings/test",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  // ── Agents ──────────────────────────────────────────────────────────────────
  listAgents: () => request<Agent[]>("/agents"),
  installAgent: (id: string) =>
    request<{ ok: true }>(`/agents/${id}/install`, { method: "POST" }),
  uninstallAgent: (id: string) =>
    request<{ ok: true }>(`/agents/${id}/install`, { method: "DELETE" }),
  promoteAgent: (id: string) =>
    request<{ ok: true }>(`/agents/${id}/promote`, { method: "POST" }),

  listProjects: () => request<ConversationProject[]>("/conversations/projects"),
  createProject: (name: string) => request<ConversationProject>("/conversations/projects", { method: "POST", body: JSON.stringify({ name }) }),
  projectConversations: (id: string) => request<Conversation[]>(`/conversations/projects/${id}/conversations`),
  moveConversation: (id: string, projectId: string | null) => request<Conversation>(`/conversations/${id}/project`, { method: "PUT", body: JSON.stringify({ projectId }) }),
  // ── Conversations ───────────────────────────────────────────────────────────
  listConversations: (limit: number, cursor?: string) =>
    request<{ items: Conversation[]; nextCursor: string | null }>(
      `/conversations?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    ),

  createConversation: (title?: string, agentId?: string, featureScope?: string, projectId?: string, choice?: Pick<ChatTurnOptions, "modelId" | "providerId">) =>
    request<Conversation>("/conversations", {
      method: "POST",
      body: JSON.stringify({ title, agentId, featureScope, projectId, modelId: choice?.modelId, providerId: choice?.providerId }),
    }),

  getConversation: (id: string) =>
    request<Conversation & { messages: StoredMessage[]; hasPendingOperations?: boolean }>(
      `/conversations/${id}`
    ),

  deleteConversation: (id: string) =>
    request<{ ok: boolean }>(`/conversations/${id}`, { method: "DELETE" }),

  regenerate: (conversationId: string, afterMessageId: string) =>
    request<{ ok: boolean }>(`/conversations/${conversationId}/regenerate`, {
      method: "POST",
      body: JSON.stringify({ afterMessageId }),
    }),

  uploadFile: async (file: File, signal?: AbortSignal, purpose?: "marketing-video" | "image-compose"): Promise<UploadedAttachment> => {
    // The file itself is the body, so the server streams it to disk instead of buffering a form.
    const res = await fetch(`${BASE}/uploads${purpose ? `?purpose=${purpose}` : ""}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
      signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error ?? res.statusText);
    }
    return res.json();
  },

  sendMessage: (
    conversationId: string,
    content: string,
    onEvent: (event: AgentEvent) => void | Promise<void>,
    attachments?: UploadedAttachment[],
    // Caller may pass its own controller so a single Stop aborts both the
    // file-upload phase and the SSE stream.
    controller: AbortController = new AbortController(),
    { modelId, providerId, regenerateFrom }: ChatTurnOptions = {},
  ): AbortController => {
    (async () => {
      let localPrepared = false;
      try {
        controller.signal.throwIfAborted();
        localPrepared = await window.lotDesktop?.prepareLocalTools(conversationId) ?? false;
        controller.signal.throwIfAborted();
        const res = await fetch(
          `${BASE}/conversations/${conversationId}/messages`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ content, attachments, modelId, providerId, regenerateFrom }),
            signal: controller.signal,
          }
        );

        if (!res.ok) {
          // Surface the server's actual reason (e.g. the run-lease 409 —
          // "对话正在处理另一条消息，请稍候再试") instead of a generic
          // message, same pattern as `request()`/`uploadFile` above.
          const err = await res.json().catch(() => ({ error: "Request failed" }));
          onEvent({ type: "error", transportClosed: true, message: err.error ?? "Request failed" });
          return;
        }
        if (!res.body) {
          onEvent({ type: "error", transportClosed: true, message: "Request failed" });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamEnded = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              let event: AgentEvent | undefined;
              try {
                event = JSON.parse(line.slice(6)) as AgentEvent;
              } catch {
                // skip malformed lines
              }
              // Awaited so the handler can pace rendering (e.g. hold the
              // "tool executing" state briefly) while preserving event order.
              if (event?.type === "stream_end") {
                streamEnded = true;
                if (localPrepared) {
                  await window.lotDesktop?.finishLocalTools(conversationId).catch(() => {});
                  localPrepared = false;
                }
              }
              if (event) await onEvent(event);
            }
          }
        }
        if (!streamEnded) await onEvent({ type: "error", transportClosed: true, message: "Connection closed before the turn was finalized" });
      } catch (error) {
        if (!controller.signal.aborted) {
          onEvent({
            type: "error", transportClosed: true,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (localPrepared) await window.lotDesktop?.finishLocalTools(conversationId).catch(() => {});
      }
    })();

    return controller;
  },

  // ── Generation (image/video via conversation) ────────────────────────────
  posterCategories: (signal?: AbortSignal) => request<{ categories: string[]; orientations?: boolean }>("/poster-library/categories", { signal }),
  posterImages: (category: string, offset: number, signal?: AbortSignal, query = "", orientation = "all") =>
    request<{ items: PosterLibraryImage[]; nextOffset: number | null }>(
      `/poster-library/images?${new URLSearchParams({ category, offset: String(offset), q: query, orientation })}`, { signal }
    ),

  generate: (
    conversationId: string,
    body: {
      prompt: string;
      mediaType: "image" | "video";
      settings?: unknown;
      media?: { type: "reference_image"; url: string }[];
      input_reference?: string | string[];
      reference_video?: string | string[];
      reference_audio?: string | string[];
      first_frame?: string;
      last_frame?: string;
      model?: string;
      providerId?: string;
      /** Image scene; omitted for 自由创作. */
      scene?: string;
      posterReference?: PosterReference;
      /** 真实字体: typeset the wording on a text-free picture. */
      realText?: boolean;
      /** Optional layout/template override when regenerating from an existing real-text image. */
      poster?: PosterPreviewEdit;
      requestId?: string;
      regenerateFrom?: string;
    },
    signal?: AbortSignal,
  ) =>
    request<{
      userMessage: { id: string; content?: string; metadata?: { imageInput?: ImageInputContext } };
      assistantMessage: {
        id: string;
        role: "assistant";
        status: string;
        metadata: {
          mediaType: "image" | "video";
          status: string;
          supportsProgress?: boolean;
          assets?: { url: string; mime: string; durationSec?: number }[];
          error?: string;
          settings?: unknown;
        };
      };
      taskId: string;
      title?: string;
    }>(`/conversations/${conversationId}/generations`, {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    }),

  // Retry only the download of a generation whose vendor media succeeded but
  getImageSubmission: (conversationId: string, requestId: string) =>
    request<{
      taskId: string; title?: string;
      userMessage: { id: string; content?: string; metadata?: { imageInput?: ImageInputContext } };
      assistantMessage: { id: string; metadata?: { supportsProgress?: boolean; settings?: unknown; scene?: string } };
    }>(`/conversations/${conversationId}/generations/submissions/${encodeURIComponent(requestId)}`),

  whiteBackground: (conversationId: string, messageId: string, index: number, restore: boolean) =>
    request(`/conversations/${conversationId}/generations/${messageId}/white-background`, {
      method: "POST", body: JSON.stringify({ index, restore }),
    }),

  // whose server-side download failed (card in "下载失败" state). Returns the
  // new taskId to poll.
  redownloadGeneration: (conversationId: string, messageId: string) =>
    request<{ taskId: string }>(
      `/conversations/${conversationId}/generations/${messageId}/redownload`,
      { method: "POST" }
    ),

  /** 打包下载: the zip itself (not JSON); errors come back as the usual ApiClientError. */
  exportGeneration: async (
    conversationId: string, messageId: string, body: { preset: ExportPreset; names: string[]; compositeNames: string[] },
  ): Promise<Blob> => {
    const res = await postBinary(`/conversations/${conversationId}/generations/${messageId}/export`, body);
    return res.blob();
  },

  redoGeneration: (conversationId: string, messageId: string, body: SetRedoRequest) =>
    request<{ taskId: string; redo: GenerationRedo }>(
      `/conversations/${conversationId}/generations/${messageId}/redo`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  /** 真实字体: change one typeset image's wording or template; rendered again on the server, free. */
  editPoster: (
    conversationId: string,
    messageId: string,
    body: {
      index: number;
      fields: PosterFields;
      template: PosterTemplate;
      style?: PosterStyle;
      titleLines?: string[];
      manualTitleLines?: boolean;
    },
  ) =>
    request<{ index: number; asset: { url: string; mime: string }; poster: PosterLayout }>(
      `/conversations/${conversationId}/generations/${messageId}/poster`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  /** 改字预览: movable layers, with a flat image fallback for older servers. */
  previewPoster: async (
    conversationId: string, messageId: string, body: PosterPreviewEdit & { index: number }, signal: AbortSignal,
  ): Promise<PosterPreviewResult> => {
    const res = await postBinary(`/conversations/${conversationId}/generations/${messageId}/poster/preview`, { ...body, format: "layers" }, signal);
    return res.headers.get("content-type")?.startsWith("application/json") ? res.json() as Promise<PosterPreviewScene> : res.blob();
  },

  /** 真实字体版本回退: restore a previously saved snapshot on the server without model billing. */
  restorePoster: (conversationId: string, messageId: string, body: { index: number; versionIndex: number }) =>
    request<{ index: number; asset: { url: string; mime: string }; poster: PosterLayout }>(
      `/conversations/${conversationId}/generations/${messageId}/poster/restore`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  /** 真实字体高清/换比例导出: returns 1x or 2x PNG bytes at the requested ratio. */
  exportPoster: async (
    conversationId: string, messageId: string, body: ExportPosterOptions & { index: number },
  ): Promise<Blob> => {
    const res = await postBinary(`/conversations/${conversationId}/generations/${messageId}/poster/export`, body);
    return res.blob();
  },

  composeGeneration: (conversationId: string, messageId: string, body: { layout: ComposeLayout; gap: boolean }) =>
    request<{ composite: GenerationComposite }>(
      `/conversations/${conversationId}/generations/${messageId}/compose`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  /** 图片合成 from the composer: join picked images into one picture, posted to the conversation as a finished image. */
  composeImages: (conversationId: string, body: { urls: string[]; layout: ComposeLayout; gap: boolean; prompt: string }) =>
    request<{
      userMessage: { id: string; role: "user"; content: string };
      assistantMessage: { id: string; role: "assistant"; status: "completed"; metadata: { assets: { url: string; mime: string }[] } };
    }>(`/conversations/${conversationId}/compose`, { method: "POST", body: JSON.stringify(body) }),

  // ── Tasks ───────────────────────────────────────────────────────────────────
  createTask: (type: "image.generate" | "video.generate", input: unknown) =>
    request<{ jobId: string }>("/tasks", {
      method: "POST",
      body: JSON.stringify({ type, input }),
    }),

  getTask: (id: string) => request<TaskStatus>(`/tasks/${id}`),

  cancelTask: (id: string) =>
    request<{ ok: boolean; status: string }>(`/tasks/${id}/cancel`, { method: "POST" }),

  // ── Assets ──────────────────────────────────────────────────────────────────
  getAsset: (id: string) => request<AssetMeta>(`/assets/${id}`),

  listUploadedFiles: () => request<{ data: ManagedUpload[] }>("/assets"),

  listGeneratedImages: (before?: string, beforeId?: string) => {
    const params = new URLSearchParams();
    if (before) params.set("before", before);
    if (beforeId) params.set("beforeId", beforeId);
    const qs = params.toString();
    return request<{ data: GeneratedImageItem[] }>(`/assets/generated${qs ? `?${qs}` : ""}`);
  },

  deleteUploadedFile: (id: string) =>
    request<{ ok: boolean }>(`/assets/${id}`, { method: "DELETE" }),

  // ── Ratings ─────────────────────────────────────────────────────────────────
  setRating: (messageId: string, rating: number, feedback?: string) =>
    request<Rating>(`/ratings/${messageId}`, {
      method: "POST",
      body: JSON.stringify({ rating, feedback }),
    }),

  getRating: (messageId: string) =>
    request<Rating | null>(`/ratings/${messageId}`),

  removeRating: (messageId: string) =>
    request<{ ok: boolean }>(`/ratings/${messageId}`, { method: "DELETE" }),
};
