import { MODEL_CATEGORIES, type ModelCategory, type PresetDefinition } from "./types.js";

export const MODEL_PRESETS: readonly PresetDefinition[] = [
  // ── LLM ──
  {
    id: "openai",
    category: "llm",
    displayName: "OpenAI",
    description: "OpenAI 官方 API（Chat Completions / Responses 协议）。",
    protocol: "openai-responses",
    supportedProtocols: ["openai-responses", "openai-chat"],
    defaultBaseUrl: "https://api.openai.com/v1",
    baseUrlEnv: "OPENAI_BASE_URL",
    apiKeyEnv: "OPENAI_API_KEY",
    defaultModels: [
      { id: "gpt-4.1", label: "GPT-4.1", enabled: true, role: "chat" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini", enabled: true, role: "chat" },
      { id: "o4-mini", label: "o4-mini", enabled: true, role: "chat" },
    ],
  },
  {
    id: "anthropic",
    category: "llm",
    displayName: "Anthropic (Claude)",
    description: "Anthropic 官方 Messages API。",
    protocol: "anthropic-messages",
    supportedProtocols: ["anthropic-messages"],
    defaultBaseUrl: "https://api.anthropic.com",
    baseUrlEnv: "ANTHROPIC_BASE_URL",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    defaultModels: [
      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4", enabled: true, role: "chat" },
      { id: "claude-3-7-sonnet-20250219", label: "Claude 3.7 Sonnet", enabled: true, role: "chat" },
    ],
  },
  {
    id: "gemini",
    category: "llm",
    displayName: "Google Gemini",
    description: "Google Generative Language API（原生 generateContent / SSE 流式协议）。",
    protocol: "gemini",
    supportedProtocols: ["gemini"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    baseUrlEnv: "GEMINI_BASE_URL",
    apiKeyEnv: "GEMINI_API_KEY",
    defaultModels: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", enabled: true, role: "chat" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", enabled: true, role: "chat" },
    ],
  },
  {
    id: "deepseek",
    category: "llm",
    displayName: "DeepSeek",
    description: "DeepSeek 官方对话模型 API。",
    protocol: "openai-chat",
    supportedProtocols: ["openai-chat", "anthropic-messages"],
    defaultBaseUrl: "https://api.deepseek.com/v1",
    baseUrlEnv: "DEEPSEEK_BASE_URL",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    defaultModels: [
      { id: "deepseek-chat", label: "DeepSeek-V3 / Chat", enabled: true, role: "chat" },
      { id: "deepseek-reasoner", label: "DeepSeek-R1 / Reasoner", enabled: true, role: "chat" },
    ],
  },
  {
    id: "moonshot",
    category: "llm",
    displayName: "Kimi (Moonshot)",
    description: "月之暗面 Moonshot 官方 OpenAI 兼容接口。",
    protocol: "openai-chat",
    supportedProtocols: ["openai-chat"],
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    baseUrlEnv: "MOONSHOT_BASE_URL",
    apiKeyEnv: "MOONSHOT_API_KEY",
    defaultModels: [
      { id: "kimi-k2-0711-preview", label: "Kimi K2", enabled: true, role: "chat" },
      { id: "moonshot-v1-8k", label: "Moonshot V1 8K", enabled: true, role: "chat" },
    ],
  },
  {
    id: "dashscope-llm",
    category: "llm",
    displayName: "阿里云百炼 (通义千问)",
    description: "阿里云百炼 DashScope OpenAI 兼容对话接口。",
    protocol: "openai-chat",
    supportedProtocols: ["openai-chat", "openai-responses", "anthropic-messages"],
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    baseUrlEnv: "DASHSCOPE_LLM_BASE_URL",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    defaultModels: [
      { id: "qwen-plus", label: "Qwen Plus", enabled: true, role: "chat" },
      { id: "qwen-max", label: "Qwen Max", enabled: true, role: "chat" },
      { id: "qwen-vl-max-latest", label: "Qwen VL Max", enabled: true, role: "chat" },
    ],
  },
  {
    id: "volcengine-llm",
    category: "llm",
    displayName: "火山方舟 (豆包 LLM)",
    description: "火山方舟 Ark 大语言模型推理接口。",
    protocol: "openai-chat",
    supportedProtocols: ["openai-chat", "openai-responses"],
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    baseUrlEnv: "ARK_BASE_URL",
    apiKeyEnv: "ARK_API_KEY",
    defaultModels: [
      { id: "doubao-seed-1-6-250615", label: "Doubao Seed 1.6", enabled: true, role: "chat" },
    ],
  },

  // ── Image (GPT & Seedream only) ──
  {
    id: "openai-image",
    category: "image",
    displayName: "OpenAI GPT Image",
    description: "OpenAI 官方图片生成与编辑接口（/images/generations & multipart /images/edits）。",
    protocol: "openai-images",
    supportedProtocols: ["openai-images"],
    defaultBaseUrl: "https://api.openai.com/v1",
    baseUrlEnv: "OPENAI_IMAGE_BASE_URL",
    apiKeyEnv: "IMAGE_GEN_API_KEY",
    defaultModels: [
      { id: "gpt-image-1.5", label: "GPT Image 1.5", enabled: true, role: "image" },
      { id: "gpt-image-1", label: "GPT Image 1", enabled: true, role: "image" },
    ],
  },
  {
    id: "volcengine-seedream",
    category: "image",
    displayName: "火山方舟 Seedream",
    description: "火山引擎 Ark 官方 Seedream 图片生成模型（/api/v3/images/generations）。",
    protocol: "volcengine-seedream",
    supportedProtocols: ["volcengine-seedream"],
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    baseUrlEnv: "SEEDREAM_BASE_URL",
    apiKeyEnv: "ARK_API_KEY",
    defaultModels: [
      { id: "doubao-seedream-5-0-pro", label: "Seedream 5.0 Pro", enabled: true, role: "image" },
      { id: "doubao-seedream-4-5-251128", label: "Seedream 4.5", enabled: true, role: "image" },
      { id: "doubao-seedream-3-0-t2i-250415", label: "Seedream 3.0 T2I", enabled: true, role: "image" },
    ],
  },

  // ── Video (Seedance) ──
  {
    id: "volcengine-seedance",
    category: "video",
    displayName: "火山方舟 Seedance",
    description: "火山引擎 Ark 官方 Seedance 视频生成模型（/api/v3/contents/generations/tasks）。",
    protocol: "volcengine-seedance",
    supportedProtocols: ["volcengine-seedance"],
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    baseUrlEnv: "SEEDANCE_BASE_URL",
    apiKeyEnv: "VIDEO_GEN_API_KEY",
    supportsVolcAssets: true,
    defaultModels: [
      { id: "doubao-seedance-2-0", label: "Seedance 2.0", enabled: true, role: "video" },
      { id: "doubao-seedance-2-5", label: "Seedance 2.5", enabled: true, role: "video" },
      { id: "doubao-seedance-1-5-pro-251215", label: "Seedance 1.5 Pro", enabled: true, role: "video" },
    ],
  },
];

export function findPreset(id: string): PresetDefinition | undefined {
  return MODEL_PRESETS.find((preset) => preset.id === id);
}

export function listPresets(category?: ModelCategory): PresetDefinition[] {
  if (!category || !MODEL_CATEGORIES.includes(category)) return [...MODEL_PRESETS];
  return MODEL_PRESETS.filter((preset) => preset.category === category);
}

export function resolvePresetBaseUrl(preset: PresetDefinition): string {
  const fromEnv = preset.baseUrlEnv ? process.env[preset.baseUrlEnv]?.trim() : "";
  if (fromEnv) return fromEnv;
  if (preset.category === "llm" && preset.id === "openai") {
    return process.env.OPENAI_BASE_URL?.trim() || preset.defaultBaseUrl;
  }
  return preset.defaultBaseUrl;
}

export function resolvePresetEnvKey(preset: PresetDefinition): string {
  if (preset.apiKeyEnv && process.env[preset.apiKeyEnv]?.trim()) {
    return process.env[preset.apiKeyEnv]!.trim();
  }
  if (preset.id === "volcengine-seedream" && process.env.IMAGE_GEN_API_KEY?.trim()) {
    return process.env.IMAGE_GEN_API_KEY.trim();
  }
  if (preset.id === "volcengine-seedance" && process.env.ARK_API_KEY?.trim()) {
    return process.env.ARK_API_KEY.trim();
  }
  return "";
}

export const PRESET_SAFE_HOSTS: ReadonlySet<string> = new Set(
  MODEL_PRESETS.flatMap((preset) => {
    try {
      return [new URL(preset.defaultBaseUrl).hostname.toLowerCase()];
    } catch {
      return [];
    }
  }).concat(["ark.ap-southeast.bytepluses.com"]),
);
