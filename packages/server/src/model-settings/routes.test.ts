import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { createModelSettingsRoutes } from "./routes.js";
import type { ModelSettingsRepository } from "./repository.js";
import { ModelSettingsService } from "./service.js";
import type { ModelCategory, ModelDefaultBinding, ModelProviderRecord } from "./types.js";

function createApp() {
  const providers = new Map<string, ModelProviderRecord>();
  const defaults = new Map<string, ModelDefaultBinding>();
  const repo: ModelSettingsRepository = {
    async listProviders(category?: ModelCategory) {
      const all = [...providers.values()];
      return category ? all.filter((p) => p.category === category) : all;
    },
    async getProvider(id) {
      return providers.get(id) ?? null;
    },
    async createProvider(record) {
      const saved = { ...record, updatedAt: new Date().toISOString() };
      providers.set(saved.id, saved);
      return saved;
    },
    async upsertProvider(record) {
      const saved = { ...record, updatedAt: new Date().toISOString() };
      providers.set(saved.id, saved);
      return saved;
    },
    async deleteProvider(id) {
      return providers.delete(id);
    },
    async listDefaults() {
      return [...defaults.values()];
    },
    async setDefaults(entries) {
      for (const e of entries) defaults.set(e.scene, e);
    },
  };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [] }, { status: 200 }));
  const service = new ModelSettingsService(repo, {
    validateBaseUrl: async () => {},
    fetchImpl: fetcher,
  });
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => {
    c.set("userId", "local-user");
    await next();
  });
  app.route("/api/model-settings", createModelSettingsRoutes(service));
  return { app, fetcher };
}

describe("Model Settings HTTP routes", () => {
  it("lists presets, saves providers, binds defaults, tests connectivity, and sets no-store cache header", async () => {
    const { app } = createApp();

    const listRes = await app.request("/api/model-settings");
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("no-store");
    const snap = await listRes.json() as { presets: unknown[]; providers: unknown[] };
    expect(snap.presets.length).toBeGreaterThanOrEqual(8);

    const createRes = await app.request("/api/model-settings/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "my-openai",
        category: "llm",
        displayName: "My OpenAI",
        protocol: "openai-responses",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test-secret-1234",
        models: [{ id: "gpt-4.1", enabled: true }],
      }),
    });
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json() as { provider: Record<string, unknown> };
    expect(createdBody.provider.hasApiKey).toBe(true);
    expect(createdBody.provider.apiKey).toBeUndefined();

    const defaultRes = await app.request("/api/model-settings/defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defaults: { llm_default: { providerId: "my-openai", modelId: "gpt-4.1" } },
      }),
    });
    expect(defaultRes.status).toBe(200);
    const defaultBody = await defaultRes.json() as { defaults: Record<string, { providerId: string; modelId: string }> };
    expect(defaultBody.defaults.llm_default).toEqual({ providerId: "my-openai", modelId: "gpt-4.1" });

    const testRes = await app.request("/api/model-settings/providers/my-openai/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(testRes.status).toBe(200);
    expect(await testRes.json()).toMatchObject({ ok: true });

    const delRes = await app.request("/api/model-settings/providers/my-openai", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });
  });

  it("returns structured 400 and 404 errors on invalid payloads", async () => {
    const { app } = createApp();
    const badJson = await app.request("/api/model-settings/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });
    expect(badJson.status).toBe(400);

    const missing = await app.request("/api/model-settings/providers/unknown/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(missing.status).toBe(404);
  });
});
