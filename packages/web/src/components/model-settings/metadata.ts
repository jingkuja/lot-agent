import type {
  CreateProviderPayload,
  ModelCategory,
  ModelDefaultScene,
  ModelProtocol,
  PresetDefinition,
  ProviderModelEntry,
  ProviderSettings,
  PublicModelProvider,
  RetryPolicy,
  UpsertProviderPayload,
} from "../../api/client.js";

export type ProviderSelectionMode = "providers" | "custom";

export interface CategoryMeta {
  id: ModelCategory;
  label: string;
  hint: string;
  scenes: readonly ModelDefaultScene[];
}

export const CATEGORIES: readonly CategoryMeta[] = [
  {
    id: "llm",
    label: "LLM",
    hint: "对话、标题、PPT 与合同分析推理模型",
    scenes: ["llm_default", "llm_utility"],
  },
  {
    id: "image",
    label: "图片模型",
    hint: "支持 OpenAI GPT Image 与火山方舟 Seedream",
    scenes: ["image_default"],
  },
  {
    id: "video",
    label: "视频模型",
    hint: "支持火山方舟 Seedance 与兼容视频生成模型",
    scenes: ["video_default"],
  },
];

export interface ProtocolOption {
  value: ModelProtocol;
  label: string;
  placeholderUrl: string;
}

export const PROTOCOL_OPTIONS_BY_CATEGORY: Record<ModelCategory, readonly ProtocolOption[]> = {
  llm: [
    { value: "openai-chat", label: "OpenAI Chat Completions", placeholderUrl: "https://api.openai.com/v1" },
    { value: "openai-responses", label: "OpenAI Responses", placeholderUrl: "https://api.openai.com/v1" },
    { value: "anthropic-messages", label: "Anthropic Messages", placeholderUrl: "https://api.anthropic.com" },
    { value: "gemini", label: "Google Gemini", placeholderUrl: "https://generativelanguage.googleapis.com" },
  ],
  image: [
    { value: "openai-images", label: "OpenAI Images (GPT Image)", placeholderUrl: "https://api.openai.com/v1" },
    { value: "volcengine-seedream", label: "火山方舟 Seedream", placeholderUrl: "https://ark.cn-beijing.volces.com/api/v3" },
  ],
  video: [
    { value: "volcengine-seedance", label: "火山方舟 Seedance", placeholderUrl: "https://ark.cn-beijing.volces.com/api/v3" },
    { value: "openai-video", label: "OpenAI Video 兼容", placeholderUrl: "https://api.openai.com/v1" },
  ],
};

export const RETRY_POLICY_OPTIONS: readonly { value: RetryPolicy; label: string }[] = [
  { value: "default", label: "默认（仅临时错误）" },
  { value: "none", label: "不重试" },
  { value: "conservative", label: "保守重试" },
];

export const SCENE_META: Record<ModelDefaultScene, { label: string; hint: string }> = {
  llm_default: { label: "默认对话模型", hint: "通用对话、PPT 与合同分析默认使用" },
  llm_utility: { label: "辅助轻量模型", hint: "标题生成、上下文压缩与后台记忆抽取" },
  image_default: { label: "默认图片模型", hint: "图片生成默认出图模型" },
  video_default: { label: "默认视频模型", hint: "视频生成默认模型" },
};

export const PROVIDER_ID_REGEX = /^[a-z][a-z0-9_-]{0,63}$/;

export interface ProviderDraft {
  id: string;
  category: ModelCategory;
  kind: "preset" | "custom";
  displayName: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKeyInput: string;
  hasApiKey: boolean;
  maskedApiKey: string;
  usingEnvKey: boolean;
  clearApiKey: boolean;
  accessKeyInput: string;
  secretKeyInput: string;
  hasAccessKey: boolean;
  maskedAccessKey: string;
  hasSecretKey: boolean;
  maskedSecretKey: string;
  clearExtraSecrets: boolean;
  retryPolicy: RetryPolicy;
  models: ProviderModelEntry[];
  settings: ProviderSettings;
  enabled: boolean;
}

export interface CustomProviderDraft {
  id: string;
  category: ModelCategory;
  displayName: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey: string;
  retryPolicy: RetryPolicy;
  models: ProviderModelEntry[];
  settings: ProviderSettings;
}

export interface SceneModelOption {
  value: string;
  providerId: string;
  modelId: string;
  label: string;
}

export function protocolLabel(category: ModelCategory, protocol: ModelProtocol): string {
  const found = PROTOCOL_OPTIONS_BY_CATEGORY[category].find((item) => item.value === protocol);
  return found?.label ?? protocol;
}

export function defaultRoleForCategory(category: ModelCategory): ProviderModelEntry["role"] {
  if (category === "llm") return "chat";
  if (category === "image") return "image";
  return "video";
}

export function buildProviderDraft(
  preset: PresetDefinition | undefined,
  saved: PublicModelProvider | undefined,
): ProviderDraft {
  if (saved) {
    return {
      id: saved.id,
      category: saved.category,
      kind: saved.kind,
      displayName: saved.displayName,
      protocol: saved.protocol,
      baseUrl: saved.baseUrl || preset?.defaultBaseUrl || "",
      apiKeyInput: "",
      hasApiKey: saved.hasApiKey,
      maskedApiKey: saved.maskedApiKey,
      usingEnvKey: saved.usingEnvKey === true,
      clearApiKey: false,
      accessKeyInput: "",
      secretKeyInput: "",
      hasAccessKey: saved.hasAccessKey,
      maskedAccessKey: saved.maskedAccessKey,
      hasSecretKey: saved.hasSecretKey,
      maskedSecretKey: saved.maskedSecretKey,
      clearExtraSecrets: false,
      retryPolicy: saved.retryPolicy,
      models: saved.models.map((item) => ({ ...item })),
      settings: { ...saved.settings },
      enabled: saved.enabled,
    };
  }
  if (!preset) {
    throw new Error("Missing preset or saved provider");
  }
  return {
    id: preset.id,
    category: preset.category,
    kind: "preset",
    displayName: preset.displayName,
    protocol: preset.protocol,
    baseUrl: preset.defaultBaseUrl,
    apiKeyInput: "",
    hasApiKey: false,
    maskedApiKey: "",
    usingEnvKey: false,
    clearApiKey: false,
    accessKeyInput: "",
    secretKeyInput: "",
    hasAccessKey: false,
    maskedAccessKey: "",
    hasSecretKey: false,
    maskedSecretKey: "",
    clearExtraSecrets: false,
    retryPolicy: "default",
    models: preset.defaultModels.map((item) => ({ ...item })),
    settings: {},
    enabled: true,
  };
}

export function createEmptyCustomDraft(category: ModelCategory): CustomProviderDraft {
  const firstProtocol = PROTOCOL_OPTIONS_BY_CATEGORY[category][0];
  return {
    id: "",
    category,
    displayName: "",
    protocol: firstProtocol.value,
    baseUrl: "",
    apiKey: "",
    retryPolicy: "default",
    models: [{ id: "", label: "", enabled: true, role: defaultRoleForCategory(category) }],
    settings: {},
  };
}

export function normalizeModelEntries(
  models: ProviderModelEntry[],
  category: ModelCategory,
): ProviderModelEntry[] {
  const seen = new Set<string>();
  const out: ProviderModelEntry[] = [];
  for (const item of models) {
    const id = item.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      ...(item.label?.trim() ? { label: item.label.trim() } : {}),
      enabled: item.enabled !== false,
      ...(item.role ? { role: item.role } : { role: defaultRoleForCategory(category) }),
      ...(item.protocolOverride ? { protocolOverride: item.protocolOverride } : {}),
    });
  }
  return out;
}

export function cleanProviderSettings(settings: ProviderSettings, protocol: ModelProtocol): ProviderSettings {
  const out: ProviderSettings = {};
  if (settings.customHeaders && Object.keys(settings.customHeaders).length > 0) {
    out.customHeaders = settings.customHeaders;
  }
  if (protocol === "gemini" && settings.geminiApiVersion) {
    out.geminiApiVersion = settings.geminiApiVersion;
  }
  if (protocol === "openai-images" && settings.openaiEditMode) {
    out.openaiEditMode = settings.openaiEditMode;
  }
  if (protocol === "volcengine-seedance") {
    if (settings.volcAssetEnabled !== undefined) out.volcAssetEnabled = settings.volcAssetEnabled;
    if (settings.volcProjectName?.trim()) out.volcProjectName = settings.volcProjectName.trim();
    if (settings.volcAssetHost?.trim()) out.volcAssetHost = settings.volcAssetHost.trim();
  }
  return out;
}

export function validateCustomDraft(draft: CustomProviderDraft): string | null {
  const id = draft.id.trim();
  if (!PROVIDER_ID_REGEX.test(id)) {
    return "Provider ID 需以小写字母开头，仅包含小写字母、数字、- 和 _";
  }
  if (!draft.displayName.trim()) {
    return "显示名称不能为空";
  }
  const baseUrl = draft.baseUrl.trim();
  if (!baseUrl) {
    return "请填写 API 地址";
  }
  try {
    const parsed = new URL(baseUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return "API 地址仅支持 http:// 或 https://";
    }
  } catch {
    return "API 地址格式无效";
  }
  if (!draft.apiKey.trim()) {
    return "请输入 API 密钥";
  }
  return null;
}

export function buildCreatePayload(draft: CustomProviderDraft): CreateProviderPayload {
  return {
    id: draft.id.trim(),
    category: draft.category,
    displayName: draft.displayName.trim(),
    protocol: draft.protocol,
    baseUrl: draft.baseUrl.trim(),
    apiKey: draft.apiKey.trim(),
    retryPolicy: draft.retryPolicy,
    models: normalizeModelEntries(draft.models, draft.category),
    settings: cleanProviderSettings(draft.settings, draft.protocol),
    enabled: true,
  };
}

export function buildUpsertPayload(draft: ProviderDraft): UpsertProviderPayload {
  const payload: UpsertProviderPayload = {
    category: draft.category,
    displayName: draft.displayName.trim() || draft.id,
    protocol: draft.protocol,
    baseUrl: draft.baseUrl.trim(),
    retryPolicy: draft.retryPolicy,
    models: normalizeModelEntries(draft.models, draft.category),
    settings: cleanProviderSettings(draft.settings, draft.protocol),
    enabled: draft.enabled,
  };
  if (draft.apiKeyInput.trim()) {
    payload.apiKey = draft.apiKeyInput.trim();
  } else if (draft.clearApiKey) {
    payload.clearApiKey = true;
  }
  if (draft.accessKeyInput.trim()) {
    payload.accessKey = draft.accessKeyInput.trim();
  }
  if (draft.secretKeyInput.trim()) {
    payload.secretKey = draft.secretKeyInput.trim();
  }
  if (draft.clearExtraSecrets && !draft.accessKeyInput.trim() && !draft.secretKeyInput.trim()) {
    payload.clearExtraSecrets = true;
  }
  return payload;
}

export function isSameModelCatalog(
  current: ProviderModelEntry[],
  defaults: ProviderModelEntry[],
): boolean {
  if (current.length !== defaults.length) return false;
  return current.every((item, idx) => {
    const target = defaults[idx];
    return (
      item.id.trim() === target.id.trim()
      && (item.label?.trim() ?? "") === (target.label?.trim() ?? "")
      && item.enabled !== false === (target.enabled !== false)
    );
  });
}

export function collectSceneModelOptions(
  providers: PublicModelProvider[],
  category: ModelCategory,
  _scene: ModelDefaultScene,
): SceneModelOption[] {
  const active = providers.filter(
    (p) => p.category === category && p.enabled && (p.hasApiKey || p.usingEnvKey),
  );
  const all: SceneModelOption[] = [];
  for (const p of active) {
    for (const m of p.models) {
      if (!m.enabled) continue;
      all.push({
        value: `${p.id}::${m.id}`,
        providerId: p.id,
        modelId: m.id,
        label: `${m.label?.trim() || m.id} (${p.displayName})`,
      });
    }
  }
  return all;
}
