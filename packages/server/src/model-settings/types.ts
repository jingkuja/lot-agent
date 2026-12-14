import { z, type LLMRetryPolicy } from "@lot-agent/core";

export const MODEL_CATEGORIES = ["llm", "image", "video"] as const;
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

export const LLM_PROTOCOLS = ["openai-chat", "openai-responses", "anthropic-messages", "gemini"] as const;
export const IMAGE_PROTOCOLS = ["openai-images", "volcengine-seedream"] as const;
export const VIDEO_PROTOCOLS = ["volcengine-seedance", "openai-video"] as const;

export const MODEL_PROTOCOLS_BY_CATEGORY = {
  llm: LLM_PROTOCOLS,
  image: IMAGE_PROTOCOLS,
  video: VIDEO_PROTOCOLS,
} as const;

export type LlmProtocol = (typeof LLM_PROTOCOLS)[number];
export type ImageProtocol = (typeof IMAGE_PROTOCOLS)[number];
export type VideoProtocol = (typeof VIDEO_PROTOCOLS)[number];
export type ModelProtocol = LlmProtocol | ImageProtocol | VideoProtocol;

export const RETRY_POLICIES = ["default", "none", "conservative"] as const;

export const MODEL_DEFAULT_SCENES = [
  "llm_default",
  "llm_utility",
  "image_default",
  "video_default",
] as const;
export type ModelDefaultScene = (typeof MODEL_DEFAULT_SCENES)[number];

export const SCENE_CATEGORY_MAP: Record<ModelDefaultScene, ModelCategory> = {
  llm_default: "llm",
  llm_utility: "llm",
  image_default: "image",
  video_default: "video",
};

export interface ProviderModelEntry {
  id: string;
  label?: string;
  enabled: boolean;
  role?: "chat" | "image" | "video";
  protocolOverride?: ModelProtocol;
}

export interface ProviderExtraSecrets {
  accessKey?: string;
  secretKey?: string;
}

export interface ProviderSettings {
  customHeaders?: Record<string, string>;
  geminiApiVersion?: "v1" | "v1beta";
  openaiEditMode?: "multipart" | "json";
  volcAssetEnabled?: boolean;
  volcProjectName?: string;
  volcAssetHost?: string;
}

export interface ModelProviderRecord {
  id: string;
  category: ModelCategory;
  kind: "preset" | "custom";
  presetId: string | null;
  displayName: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey: string;
  extraSecrets: ProviderExtraSecrets;
  retryPolicy: LLMRetryPolicy;
  models: ProviderModelEntry[];
  settings: ProviderSettings;
  enabled: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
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
  retryPolicy: LLMRetryPolicy;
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

export interface ModelDefaultBinding {
  scene: ModelDefaultScene;
  providerId: string | null;
  modelId: string;
}

export interface ModelSettingsSnapshot {
  presets: PresetDefinition[];
  providers: PublicModelProvider[];
  defaults: Record<ModelDefaultScene, { providerId: string | null; modelId: string }>;
}

export interface ResolvedModelTarget {
  category: ModelCategory;
  providerId: string;
  displayName: string;
  modelId: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey: string;
  extraSecrets: ProviderExtraSecrets;
  retryPolicy: LLMRetryPolicy;
  settings: ProviderSettings;
}

export const PROVIDER_ID_REGEX = /^[a-z][a-z0-9_-]{0,63}$/;

export const ProviderModelEntrySchema = z.object({
  id: z.string().trim().min(1).max(160),
  label: z.string().trim().max(160).optional(),
  enabled: z.boolean().default(true),
  role: z.enum(["chat", "image", "video"]).optional(),
  protocolOverride: z.enum([
    ...LLM_PROTOCOLS,
    ...IMAGE_PROTOCOLS,
    ...VIDEO_PROTOCOLS,
  ]).optional(),
}).strict();

export const ProviderSettingsSchema = z.object({
  customHeaders: z.record(z.string().trim().min(1).max(80), z.string().max(1024)).optional(),
  geminiApiVersion: z.enum(["v1", "v1beta"]).optional(),
  openaiEditMode: z.enum(["multipart", "json"]).optional(),
  volcAssetEnabled: z.boolean().optional(),
  volcProjectName: z.string().trim().max(120).optional(),
  volcAssetHost: z.string().trim().max(160).optional(),
}).strict();

const AllProtocolSchema = z.enum([
  ...LLM_PROTOCOLS,
  ...IMAGE_PROTOCOLS,
  ...VIDEO_PROTOCOLS,
]);

export const CreateProviderSchema = z.object({
  id: z.string().trim().regex(PROVIDER_ID_REGEX, "Provider ID 需以小写字母开头，仅包含小写字母、数字、- 和 _"),
  category: z.enum(MODEL_CATEGORIES),
  displayName: z.string().trim().min(1, "显示名称不能为空").max(120),
  protocol: AllProtocolSchema,
  baseUrl: z.string().trim().min(1, "API 地址不能为空").max(512),
  apiKey: z.string().trim().max(2048).optional(),
  accessKey: z.string().trim().max(512).optional(),
  secretKey: z.string().trim().max(512).optional(),
  retryPolicy: z.enum(RETRY_POLICIES).default("default"),
  models: z.array(ProviderModelEntrySchema).max(200).default([]),
  settings: ProviderSettingsSchema.default({}),
  enabled: z.boolean().default(true),
}).strict();

export const UpsertProviderSchema = z.object({
  category: z.enum(MODEL_CATEGORIES).optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
  protocol: AllProtocolSchema.optional(),
  baseUrl: z.string().trim().max(512).optional(),
  apiKey: z.string().trim().max(2048).optional(),
  clearApiKey: z.boolean().optional(),
  accessKey: z.string().trim().max(512).optional(),
  secretKey: z.string().trim().max(512).optional(),
  clearExtraSecrets: z.boolean().optional(),
  retryPolicy: z.enum(RETRY_POLICIES).optional(),
  models: z.array(ProviderModelEntrySchema).max(200).optional(),
  settings: ProviderSettingsSchema.optional(),
  enabled: z.boolean().optional(),
}).strict();

export const UpdateDefaultsSchema = z.object({
  defaults: z.record(
    z.enum(MODEL_DEFAULT_SCENES),
    z.object({
      providerId: z.string().trim().nullable(),
      modelId: z.string().trim().max(160),
    }).strict(),
  ),
}).strict();

export const TestProviderSchema = z.object({
  providerId: z.string().trim().regex(PROVIDER_ID_REGEX).optional(),
  category: z.enum(MODEL_CATEGORIES).optional(),
  protocol: AllProtocolSchema.optional(),
  baseUrl: z.string().trim().max(512).optional(),
  apiKey: z.string().trim().max(2048).optional(),
  modelId: z.string().trim().max(160).optional(),
  settings: ProviderSettingsSchema.optional(),
}).strict();
