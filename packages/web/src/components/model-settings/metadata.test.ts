import { describe, expect, it } from "vitest";
import type { PresetDefinition, PublicModelProvider } from "../../api/client.js";
import {
  buildCreatePayload,
  buildProviderDraft,
  buildUpsertPayload,
  collectSceneModelOptions,
  createEmptyCustomDraft,
  validateCustomDraft,
} from "./metadata.js";

const deepseekPreset: PresetDefinition = {
  id: "deepseek",
  category: "llm",
  displayName: "DeepSeek",
  description: "DeepSeek API",
  protocol: "openai-chat",
  supportedProtocols: ["openai-chat", "anthropic-messages"],
  defaultBaseUrl: "https://api.deepseek.com/v1",
  baseUrlEnv: "DEEPSEEK_BASE_URL",
  apiKeyEnv: "DEEPSEEK_API_KEY",
  defaultModels: [
    { id: "deepseek-chat", label: "DeepSeek-V3", enabled: true, role: "chat" },
  ],
};

const savedDeepseek: PublicModelProvider = {
  id: "deepseek",
  category: "llm",
  kind: "preset",
  presetId: "deepseek",
  displayName: "DeepSeek",
  protocol: "anthropic-messages",
  baseUrl: "https://api.deepseek.com/anthropic",
  hasApiKey: true,
  maskedApiKey: "sk-4ab8d••••5693",
  hasAccessKey: false,
  maskedAccessKey: "",
  hasSecretKey: false,
  maskedSecretKey: "",
  retryPolicy: "default",
  models: [{ id: "deepseek-chat", label: "DeepSeek-V3", enabled: true, role: "chat" }],
  settings: {},
  enabled: true,
  sortOrder: 0,
};

describe("model settings metadata helpers", () => {
  it("builds draft without pre-filling masked key and preserves secret on unchanged upsert", () => {
    const draft = buildProviderDraft(deepseekPreset, savedDeepseek);
    expect(draft.hasApiKey).toBe(true);
    expect(draft.apiKeyInput).toBe("");
    const payload = buildUpsertPayload(draft);
    expect(payload.apiKey).toBeUndefined();
    expect(payload.clearApiKey).toBeUndefined();
    expect(payload.protocol).toBe("anthropic-messages");

    const cleared = buildUpsertPayload({ ...draft, clearApiKey: true });
    expect(cleared.clearApiKey).toBe(true);
  });

  it("includes Volcengine IAM AK/SK only when entered or cleared", () => {
    const seedancePreset: PresetDefinition = {
      id: "volcengine-seedance",
      category: "video",
      displayName: "火山方舟 Seedance",
      description: "Ark Seedance",
      protocol: "volcengine-seedance",
      supportedProtocols: ["volcengine-seedance"],
      defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      defaultModels: [{ id: "doubao-seedance-2-0", enabled: true, role: "video" }],
      supportsVolcAssets: true,
    };
    const draft = buildProviderDraft(seedancePreset, undefined);
    const updated = buildUpsertPayload({
      ...draft,
      apiKeyInput: "ark-key",
      accessKeyInput: "ak-123",
      secretKeyInput: "sk-456",
      settings: { volcAssetEnabled: true, volcProjectName: "proj-a" },
    });
    expect(updated).toMatchObject({
      apiKey: "ark-key",
      accessKey: "ak-123",
      secretKey: "sk-456",
      settings: { volcAssetEnabled: true, volcProjectName: "proj-a" },
    });
  });

  it("validates custom API draft and builds create payload", () => {
    const empty = createEmptyCustomDraft("llm");
    expect(validateCustomDraft(empty)).toContain("Provider ID");
    expect(validateCustomDraft({
      ...empty,
      id: "acme-gateway",
      displayName: "Acme",
      baseUrl: "ftp://bad.host",
      apiKey: "k",
    })).toContain("http://");

    const valid = {
      ...empty,
      id: "acme-gateway",
      displayName: "Acme Gateway",
      protocol: "gemini" as const,
      baseUrl: "https://gateway.example/gemini",
      apiKey: "secret-key",
      models: [{ id: "gemini-2.5-pro", label: "Gemini Pro", enabled: true, role: "chat" as const }],
    };
    expect(validateCustomDraft(valid)).toBeNull();
    expect(buildCreatePayload(valid)).toMatchObject({
      id: "acme-gateway",
      category: "llm",
      protocol: "gemini",
      baseUrl: "https://gateway.example/gemini",
      apiKey: "secret-key",
    });
  });

  it("collects enabled scene model options for each category", () => {
    const providers: PublicModelProvider[] = [
      {
        ...savedDeepseek,
        id: "volcengine-seedance",
        category: "video",
        displayName: "火山方舟",
        protocol: "volcengine-seedance",
        models: [
          { id: "doubao-seedance-2-0", enabled: true, role: "video" },
          { id: "disabled-video", enabled: false, role: "video" },
        ],
      },
    ];

    expect(collectSceneModelOptions(providers, "video", "video_default").map((o) => o.modelId))
      .toEqual(["doubao-seedance-2-0"]);
  });
});
