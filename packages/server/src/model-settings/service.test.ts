import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelSettingsRepository } from "./repository.js";
import { maskSecret, ModelSettingsError, ModelSettingsService, validateProviderBaseUrl } from "./service.js";
import type { ModelCategory, ModelDefaultBinding, ModelProviderRecord } from "./types.js";

function createMemoryRepo(): ModelSettingsRepository {
  const providers = new Map<string, ModelProviderRecord>();
  const defaults = new Map<string, ModelDefaultBinding>();

  return {
    async listProviders(category?: ModelCategory) {
      const all = [...providers.values()];
      return category ? all.filter((item) => item.category === category) : all;
    },
    async getProvider(id: string) {
      return providers.get(id) ?? null;
    },
    async createProvider(record) {
      const saved: ModelProviderRecord = { ...record, updatedAt: new Date().toISOString() };
      providers.set(saved.id, saved);
      return saved;
    },
    async upsertProvider(record) {
      const saved: ModelProviderRecord = { ...record, updatedAt: new Date().toISOString() };
      providers.set(saved.id, saved);
      return saved;
    },
    async deleteProvider(id: string) {
      return providers.delete(id);
    },
    async listDefaults() {
      return [...defaults.values()];
    },
    async setDefaults(entries) {
      for (const entry of entries) {
        defaults.set(entry.scene, entry);
      }
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ModelSettingsService", () => {
  it("masks secrets without leaking plaintext values", () => {
    expect(maskSecret("")).toBe("");
    expect(maskSecret("short")).toBe("••••••");
    expect(maskSecret("12345678")).toBe("123••••78");
    const masked = maskSecret("sk-4ab8d1234567890abcdef5693");
    expect(masked).toContain("sk-4ab8d");
    expect(masked).toContain("5693");
    expect(masked).not.toContain("1234567890abcdef");
  });

  it("blocks cloud metadata and loopback URLs via validateProviderBaseUrl", async () => {
    await expect(validateProviderBaseUrl("http://169.254.169.254/latest")).rejects.toMatchObject({
      code: "SSRF_BLOCKED",
      status: 400,
    });
    await expect(validateProviderBaseUrl("http://127.0.0.1:8080/v1")).rejects.toMatchObject({
      code: "SSRF_BLOCKED",
      status: 400,
    });
    await expect(validateProviderBaseUrl("ftp://example.com")).rejects.toMatchObject({
      code: "INVALID_BASE_URL",
      status: 400,
    });
    await expect(validateProviderBaseUrl("https://api.openai.com/v1")).resolves.toBeUndefined();
  });

  it("creates, updates, masks, and deletes custom & preset providers", async () => {
    const repo = createMemoryRepo();
    const service = new ModelSettingsService(repo, { validateBaseUrl: async () => {} });

    const created = await service.createProvider({
      id: "acme-gateway",
      category: "llm",
      displayName: "Acme Gateway",
      protocol: "openai-chat",
      baseUrl: "https://gateway.example/v1",
      apiKey: "sk-custom-secret-9999",
      retryPolicy: "conservative",
      models: [{ id: "deepseek-chat", label: "DeepSeek Chat", enabled: true }],
    });
    expect(created.hasApiKey).toBe(true);
    expect(created.maskedApiKey).not.toContain("custom-secret");
    expect("apiKey" in created).toBe(false);

    await expect(
      service.createProvider({
        id: "acme-gateway",
        category: "llm",
        displayName: "Dup",
        protocol: "openai-chat",
        baseUrl: "https://gateway.example/v1",
      }),
    ).rejects.toMatchObject({ status: 409, code: "PROVIDER_EXISTS" });

    // Upsert without passing apiKey keeps existing secret
    const updated = await service.upsertProvider("acme-gateway", {
      displayName: "Acme Updated",
    });
    expect(updated.hasApiKey).toBe(true);
    expect((await repo.getProvider("acme-gateway"))?.apiKey).toBe("sk-custom-secret-9999");

    // Clear API key explicitly
    const cleared = await service.upsertProvider("acme-gateway", { clearApiKey: true });
    expect(cleared.hasApiKey).toBe(false);

    // Preset upsert preserves extra IAM secrets when omitted
    const seedance = await service.upsertProvider("volcengine-seedance", {
      apiKey: "ark-bearer-123456",
      accessKey: "AKLT-12345678",
      secretKey: "SK-secret-value-9999",
      settings: { volcAssetEnabled: true, volcProjectName: "demo", volcAssetHost: "ark.cn-beijing.volcengineapi.com" },
    });
    expect(seedance.hasApiKey).toBe(true);
    expect(seedance.hasAccessKey).toBe(true);
    expect(seedance.hasSecretKey).toBe(true);
    expect(seedance.maskedSecretKey).not.toContain("secret-value");

    const volcCfg = await service.resolveVolcAssetConfig();
    expect(volcCfg).toMatchObject({
      enabled: true,
      apiKey: "ark-bearer-123456",
      accessKey: "AKLT-12345678",
      secretKey: "SK-secret-value-9999",
      projectName: "demo",
      assetHost: "ark.cn-beijing.volcengineapi.com",
    });

    await service.deleteProvider("acme-gateway");
    expect(await repo.getProvider("acme-gateway")).toBeNull();
  });

  it("resolves dynamic catalog, scene defaults, and media providers across all 3 categories", async () => {
    const repo = createMemoryRepo();
    const service = new ModelSettingsService(repo, { validateBaseUrl: async () => {} });

    await service.upsertProvider("gemini", {
      apiKey: "gem-key",
      models: [{ id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", enabled: true, role: "chat" }],
    });
    await service.upsertProvider("volcengine-seedream", {
      apiKey: "ark-img-key",
    });
    await service.upsertProvider("volcengine-seedance", {
      apiKey: "ark-vid-key",
    });

    await service.updateDefaults({
      defaults: {
        llm_default: { providerId: "gemini", modelId: "gemini-2.5-pro" },
        image_default: { providerId: "volcengine-seedream", modelId: "doubao-seedream-5-0-pro" },
        video_default: { providerId: "volcengine-seedance", modelId: "doubao-seedance-2-0" },
      },
    });

    const catalog = await service.getCatalog();
    expect(catalog.llm.map((m) => m.id)).toEqual(["gemini-2.5-pro"]);
    expect(catalog.image.map((m) => m.id)).toContain("doubao-seedream-5-0-pro");
    expect(catalog.video.map((m) => m.id)).toContain("doubao-seedance-2-0");
    expect(catalog.video.map((m) => m.id)).not.toContain("wan2.2-s2v");
    expect(catalog.video.map((m) => m.id)).not.toContain("videoretalk");

    const llmResolved = await service.resolveLlmProvider({ scene: "llm_default" });
    expect(llmResolved?.target).toMatchObject({ providerId: "gemini", modelId: "gemini-2.5-pro", protocol: "gemini" });

    const imgResolved = await service.resolveImageProvider();
    expect(imgResolved?.target).toMatchObject({ providerId: "volcengine-seedream", protocol: "volcengine-seedream" });

    const vidResolved = await service.resolveVideoProvider();
    expect(vidResolved?.target).toMatchObject({ providerId: "volcengine-seedance", modelId: "doubao-seedance-2-0", protocol: "volcengine-seedance" });

    // Deleting provider clears bound defaults
    await service.deleteProvider("gemini");
    const snap = await service.getSettings();
    expect(snap.defaults.llm_default).toEqual({ providerId: null, modelId: "" });
  });

  it("tests connectivity per protocol without exposing secrets", async () => {
    const repo = createMemoryRepo();
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ models: [] }, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ error: { message: "bad key" } }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ data: [] }, { status: 200 }));

    let tick = 1000;
    const service = new ModelSettingsService(repo, {
      validateBaseUrl: async () => {},
      fetchImpl: fetcher,
      now: () => (tick += 25),
    });

    const gem = await service.testProvider({
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gem-secret",
    });
    expect(gem).toEqual({ ok: true, latencyMs: 25, message: "连接测试成功" });
    expect(fetcher.mock.calls[0][0]).toBe("https://generativelanguage.googleapis.com/v1beta/models");
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>)["x-goog-api-key"]).toBe("gem-secret");

    const anth = await service.testProvider({
      protocol: "anthropic-messages",
      baseUrl: "https://api.anthropic.com",
      apiKey: "bad-key",
    });
    expect(anth.ok).toBe(false);
    expect(anth.message).toContain("401");

    await service.upsertProvider("volcengine-seedance", { apiKey: "ark-key" });
    const seedance = await service.testProvider({ providerId: "volcengine-seedance" });
    expect(seedance.ok).toBe(true);
    expect(fetcher.mock.calls[2][0]).toBe("https://ark.cn-beijing.volces.com/api/v3/models");

    await expect(
      service.testProvider({ protocol: "openai-chat", baseUrl: "https://api.openai.com/v1" }),
    ).rejects.toBeInstanceOf(ModelSettingsError);
  });
});

it("keeps the provider binding when two LLMs have the same model ID", async () => {
  const service = new ModelSettingsService(createMemoryRepo(), { validateBaseUrl: async () => {} });
  for (const id of ["first", "second"]) await service.createProvider({
    id, category: "llm", displayName: id, protocol: "openai-chat", baseUrl: "https://example.com", apiKey: "fixture",
    models: [{ id: "shared", enabled: true }],
  });
  await expect(service.resolveModel("llm", "shared", "llm_default")).rejects.toThrow();
  await service.updateDefaults({ defaults: {
    llm_default: { providerId: "second", modelId: "shared" }, llm_utility: { providerId: "first", modelId: "shared" },
  } });
  expect((await service.getCatalog()).llm.filter(m => m.id === "shared").map(m => m.provider)).toEqual(["second", "first"]);
  expect((await service.resolveModel("llm", "shared", "llm_default"))?.providerId).toBe("second");
  expect((await service.resolveLlmProvider({ scene: "llm_utility" }))?.target.providerId).toBe("first");
  await expect(service.resolveLlmProvider({ modelId: "shared", requireUnambiguous: true })).rejects.toThrow();
  const choice = { providerId: "first", modelId: "shared" };
  expect((await service.resolveLlmProvider(choice))?.target.providerId).toBe("first");
  await service.upsertProvider("first", { enabled: false });
  await expect(service.resolveLlmProvider({ scene: "llm_utility" })).rejects.toThrow();
  await service.deleteProvider("first");
  await expect(service.resolveLlmProvider(choice)).rejects.toThrow();
});
