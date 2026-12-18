import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { ModelSettingsRepository } from "../model-settings/repository.js";
import { ModelSettingsService } from "../model-settings/service.js";
import type { ModelCategory, ModelDefaultBinding, ModelProviderRecord } from "../model-settings/types.js";
import type { AgentService } from "../services/agent-service.js";
import { createConversationRoutes, createGenerationRoutes } from "./conversations.js";

function setup(category: ModelCategory) {
  const modelId = "shared-model";
  const defaults: ModelDefaultBinding[] = [];
  const providers: ModelProviderRecord[] = ["first", "second"].map(id => ({
    id, displayName: id, kind: "custom", presetId: null, category, baseUrl: "https://example.com", apiKey: "fixture", enabled: true, sortOrder: 1,
    protocol: category === "llm" ? "openai-chat" : category === "image" ? "openai-images" : "openai-video",
    retryPolicy: "default", models: [{ id: modelId, enabled: true }], settings: {}, extraSecrets: {},
  }));
  const settings = new ModelSettingsService({
    listProviders: async (kind?: ModelCategory) => providers.filter(provider => !kind || provider.category === kind),
    listDefaults: async () => defaults,
  } as ModelSettingsRepository);
  const db = {
    pool: { transaction: (work: () => Promise<unknown>) => work() },
    getConversation: async () => ({ user_id: "u", agent_id: category }),
    createConversation: vi.fn(async (_id, _title, model, provider) => ({ model, provider })),
    addMessage: vi.fn(), updateMessageGeneration: vi.fn(),
  };
  const enqueue = vi.fn(async () => "task");
  const service = {
    db, modelSettings: settings, jobQueue: { enqueue }, generationSupportsProgress: {}, generateTitle: async () => null,
  } as unknown as AgentService;
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => { c.set("userId", "u"); await next(); });
  app.route("/conversations", createConversationRoutes(service));
  app.route("/conversations", createGenerationRoutes(service));
  const post = (path: string, body: object) => app.request("/conversations" + path, { method: "POST", body: JSON.stringify(body) });
  const disableDefault = () => {
    defaults.push({ scene: `${category}_default`, modelId, providerId: "first" });
    providers[0].enabled = false;
  };
  return { settings, db, enqueue, post, modelId, disableDefault };
}

describe("conversation provider identity", () => {
  it("accepts an explicit available selection when the saved default is disabled and lets standalone media skip LLM selection", async () => {
    const { db, post, modelId, disableDefault } = setup("llm");
    disableDefault();
    const failed = await post("", { agentId: "general" });
    expect(failed.status).toBe(409);
    expect(await failed.json()).toMatchObject({ code: "MODEL_UNAVAILABLE" });
    expect((await post("", { modelId })).status).toBe(409);
    expect((await post("", { modelId, providerId: "first" })).status).toBe(409);
    expect(db.createConversation).not.toHaveBeenCalled();
    const created = await post("", { agentId: "general", providerId: "second", modelId });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ model: modelId, provider: "second" });
    for (const agentId of ["image", "video"]) {
      const result = await post("", { agentId });
      expect(result.status).toBe(201);
      expect(await result.json()).toEqual({});
    }
  });

  it.each(["image", "video"] as const)("resolves a selected %s provider before accepting a paid job", async category => {
    const { db, settings, enqueue, post, modelId, disableDefault } = setup(category);
    const catalog = (await settings.getCatalog())[category];
    expect(catalog.filter(m => m.id === modelId).map(m => m.provider)).toEqual(["first", "second"]);
    const path = "/chat/generations";
    const input = { mediaType: category, prompt: "cat", model: modelId };
    const ambiguous = await post(path, input);
    expect(ambiguous.status).toBe(409);
    expect(await ambiguous.json()).toMatchObject({ code: "AMBIGUOUS_MODEL" });
    await expect(settings.resolveModel(category, undefined, `${category}_default`))
      .rejects.toMatchObject({ status: 409, code: "AMBIGUOUS_MODEL" });
    expect((await post(path, { ...input, model: undefined })).status).toBe(409);
    disableDefault();
    for (const payload of [input, { ...input, model: undefined }, { ...input, providerId: "first" }]) {
      const stale = await post(path, payload);
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "MODEL_UNAVAILABLE" });
    }
    expect(db.addMessage).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    const accepted = await post(path, { ...input, providerId: "second" });
    expect(accepted.status).toBe(202);
    expect(enqueue).toHaveBeenCalledWith(`${category}.generate`, expect.objectContaining({ providerId: "second", modelId }), "u");
    expect(await accepted.json()).toMatchObject({ assistantMessage: { metadata: { providerId: "second", modelId } } });
  });

  it("rejects incomplete or invalid provider selections at both entry points", async () => {
    const { post, modelId } = setup("llm");
    for (const providerId of ["", "bad id", 42, []]) {
      expect((await post("", { modelId, providerId })).status).toBe(400);
      expect((await post("/chat/generations", { mediaType: "image", model: modelId, providerId })).status).toBe(400);
    }
    expect((await post("", { providerId: "first" })).status).toBe(400);
    expect((await post("/chat/generations", { mediaType: "image", providerId: "first" })).status).toBe(400);
  });
});
