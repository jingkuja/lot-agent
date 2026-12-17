import { describe, it, expect } from "vitest";
import { AppConfigSchema } from "./schema.js";

describe("AppConfigSchema", () => {
  it("rejects config without llm.default", () => {
    expect(() => AppConfigSchema.parse({ llm: {} })).toThrow();
  });
  it("accepts a minimal valid config", () => {
    const cfg = AppConfigSchema.parse({
      llm: { default: "openai", openai: { apiKey: "x", model: "m" }, anthropic: { apiKey: "", model: "m" } },
      agent: { maxIterations: 10, systemPrompt: "hi" },
      mcp: { servers: [] },
      server: { port: 3000, host: "0.0.0.0" },
    });
    expect(cfg.llm.default).toBe("openai");
  });

  const baseCfg = {
    llm: { default: "openai", openai: { apiKey: "x", model: "m" }, anthropic: { apiKey: "", model: "m" } },
    agent: { maxIterations: 10, systemPrompt: "hi" },
    mcp: { servers: [] },
    server: { port: 3000, host: "0.0.0.0" },
  };

  it("accepts disabling compression calls but rejects negative or fractional limits", () => {
    const config = (maxCompressionAttempts: number) => ({
      ...baseCfg, agent: { ...baseCfg.agent, context: { maxCompressionAttempts, maxRawRounds: 3 } },
    });
    expect(AppConfigSchema.parse(config(0)).agent.context).toEqual({ maxCompressionAttempts: 0, maxRawRounds: 3 });
    for (const limit of [-1, 0.5]) expect(AppConfigSchema.safeParse(config(limit)).success).toBe(false);
  });

  it("parses optional model capabilities", () => {
    const cfg = AppConfigSchema.parse({
      ...baseCfg,
      models: [
        {
          id: "deepseek-v4.1-flash", type: "llm", provider: "openai", billingUnit: "token",
          inputPrice: 0.001, outputPrice: 0.002, unitPrice: 0, enabled: true,
          capabilities: { contextWindow: 128000, maxOutputTokens: 8192, vision: false, toolUse: true, reasoning: false },
        },
      ],
    });
    expect(cfg.models[0].capabilities?.contextWindow).toBe(128000);
    expect(cfg.models[0].capabilities?.toolUse).toBe(true);
  });

  it("accepts a model without capabilities (backward compatible)", () => {
    const cfg = AppConfigSchema.parse({
      ...baseCfg,
      models: [
        { id: "m1", type: "image", provider: "wanx", billingUnit: "image", inputPrice: 0, outputPrice: 0, unitPrice: 0.04, enabled: true },
      ],
    });
    expect(cfg.models[0].capabilities).toBeUndefined();
  });

  it("rejects a capabilities block with a wrong field type", () => {
    expect(() =>
      AppConfigSchema.parse({
        ...baseCfg,
        models: [
          {
            id: "m1", type: "llm", provider: "openai", billingUnit: "token",
            inputPrice: 0, outputPrice: 0, unitPrice: 0, enabled: true,
            capabilities: { contextWindow: "big" },
          },
        ],
      })
    ).toThrow();
  });

  it("defaults storage to the local driver when omitted", () => {
    const cfg = AppConfigSchema.parse(baseCfg);
    expect(cfg.storage.driver).toBe("local");
  });

  it("parses an s3 storage block", () => {
    const cfg = AppConfigSchema.parse({
      ...baseCfg,
      storage: { driver: "s3", s3: { bucket: "assets", region: "us-east-1" } },
    });
    expect(cfg.storage.driver).toBe("s3");
    expect(cfg.storage.s3?.bucket).toBe("assets");
  });

  it("rejects an unknown storage driver", () => {
    expect(() =>
      AppConfigSchema.parse({ ...baseCfg, storage: { driver: "gcs" } })
    ).toThrow();
  });

  it("validates a well-formed mcp server", () => {
    const cfg = AppConfigSchema.parse({
      ...baseCfg,
      mcp: {
        servers: [
          { id: "fs", name: "Filesystem", transport: "stdio", command: "npx", args: ["-y", "x"] },
          { id: "web", name: "Web", transport: "sse", url: "https://x", headers: { Authorization: "Bearer t" } },
        ],
      },
    });
    expect(cfg.mcp.servers).toHaveLength(2);
  });

  it("rejects an mcp server with an unknown transport", () => {
    expect(() =>
      AppConfigSchema.parse({
        ...baseCfg,
        mcp: { servers: [{ id: "x", name: "X", transport: "carrier-pigeon" }] },
      })
    ).toThrow();
  });
});
