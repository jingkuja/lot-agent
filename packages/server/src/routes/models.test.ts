import { afterEach, describe, it, expect, vi } from "vitest";
import { Hono } from "hono";
import { createModelRoutes } from "./models.js";
import { AgentService } from "../services/agent-service.js";
import { enrichCatalog, type ModelCatalogConfig } from "../models/catalog.js";

afterEach(() => vi.unstubAllEnvs());

const baseCatalogConfig: ModelCatalogConfig = {
  defaultProvider: { llm: "openai", image: "openai-images", video: "volcengine-seedance" },
  providerMap: {},
  pricing: {},
  defaultPricing: {
    llm: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
    image: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
    video: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
  },
};

function mount(service: AgentService) {
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => { c.set("userId", "u1"); await next(); });
  app.route("/", createModelRoutes(service));
  return app;
}

describe("GET /api/models", () => {
  it("returns enriched configured local models", async () => {
    const service = {
      llmConfig: { default: "openai", openai: { apiKey: "sk-llm", model: "gpt-5.4" }, anthropic: { apiKey: "", model: "" } },
      generationConfig: {
        image: { apiKey: "sk-img", modelId: "gpt-image-1.5", mock: false },
        video: { apiKey: "sk-vid", modelId: "doubao-seedance-2-0", mock: false },
      },
      debug: false,
      modelCatalog: baseCatalogConfig,
      getUserModelCatalog: AgentService.prototype.getUserModelCatalog,
    } as unknown as AgentService;

    const res = await mount(service).request("/");
    expect(res.status).toBe(200);
    const body = await res.json() as ReturnType<typeof enrichCatalog>;
    expect(body.llm[0]).toMatchObject({ id: "gpt-5.4", provider: "openai" });
    expect(body.image[0]).toMatchObject({ id: "gpt-image-1.5", provider: "openai-images" });
    expect(body.video[0]).toMatchObject({ id: "doubao-seedance-2-0", provider: "volcengine-seedance" });
  });

  it("returns empty arrays when getUserModelCatalog returns null", async () => {
    const service = {
      getUserModelCatalog: vi.fn().mockResolvedValue(null),
    } as unknown as AgentService;
    const res = await mount(service).request("/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ llm: [], image: [], video: [] });
  });

  it("filters out portrait video and wan2.2-animate-mix models in enrichCatalog", () => {
    const enriched = enrichCatalog(baseCatalogConfig, {
      llm: ["gpt-5.4", "claude-sonnet-4"],
      image: ["gpt-image-1.5"],
      video: ["videoretalk", "wan2.2-animate-mix", "doubao-seedance-2-0", "wan2.2-s2v"],
    });
    expect(enriched.llm.map((m) => m.id)).toEqual(["gpt-5.4", "claude-sonnet-4"]);
    expect(enriched.video.map((m) => m.id)).toEqual(["doubao-seedance-2-0"]);
  });
});
