import { describe, expect, it } from "vitest";
import { AgentService, type ServiceConfig } from "./agent-service.js";
import type { ModelCatalogConfig } from "../models/catalog.js";

const modelCatalog: ModelCatalogConfig = {
  providerMap: {},
  defaultProvider: { llm: "openai", image: "openai", video: "openai" },
  pricing: {},
  defaultPricing: {
    llm: { inputPrice: 1, outputPrice: 2, unitPrice: 0 },
    image: { inputPrice: 0, outputPrice: 0, unitPrice: 3 },
    video: { inputPrice: 0, outputPrice: 0, unitPrice: 4 },
  },
};

function makeService(debug: boolean, llmApiKey = ""): AgentService {
  const config: ServiceConfig = {
    llm: {
      default: "openai",
      openai: { apiKey: llmApiKey, baseUrl: "http://x", model: "env-model" },
      anthropic: { apiKey: "", model: "claude" },
    } as ServiceConfig["llm"],
    models: [],
    modelCatalog,
    debug,
    db: { path: ":memory:" },
    agent: {},
    mcpConfigPath: "",
    skillsDir: "",
  };
  return new AgentService(config);
}

describe("getUserModelCatalog — standalone local catalog", () => {
  it("returns the env LLM when debug is on even with no apiKey", async () => {
    const service = makeService(true);
    const catalog = await service.getUserModelCatalog("u1", null);
    expect(catalog).not.toBeNull();
    expect(catalog!.llm.map((m) => m.id)).toEqual(["env-model"]);
    expect(catalog!.llm[0].provider).toBe("openai");
    expect(catalog!.image).toEqual([]);
    expect(catalog!.video).toEqual([]);
  });

  it("returns the configured LLM when an env apiKey is present", async () => {
    const service = makeService(false, "sk-env");
    const catalog = await service.getUserModelCatalog("u1", null);
    expect(catalog!.llm.map((m) => m.id)).toEqual(["env-model"]);
  });

  it("returns empty lists when debug is off and no model credentials exist", async () => {
    const service = makeService(false, "");
    const catalog = await service.getUserModelCatalog("u1", null);
    expect(catalog).toEqual({ llm: [], image: [], video: [] });
  });
});
