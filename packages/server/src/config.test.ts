import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadLlmConfig, loadServiceConfig } from "./config.js";

describe("loadLlmConfig", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENAI_PROTOCOL;
    delete process.env.LLM_DEFAULT;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("applies OPENAI_* and LLM_DEFAULT env overrides", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.OPENAI_MODEL = "gpt-test";
    process.env.LLM_DEFAULT = "openai";
    process.env.OPENAI_PROTOCOL = "responses";
    const llm = loadLlmConfig();
    expect(llm.default).toBe("openai");
    expect(llm.openai.apiKey).toBe("sk-test");
    expect(llm.openai.model).toBe("gpt-test");
    expect(llm.openai.protocol).toBe("responses");
  });

  it("falls back to config defaults when env is unset", () => {
    const llm = loadLlmConfig();
    expect(llm.openai.apiKey).toBe("");
    expect(llm.openai.model).toBe("gpt-4.1");
  });

  it("validates environment overrides", () => {
    process.env.OPENAI_PROTOCOL = "invalid";
    expect(() => loadLlmConfig()).toThrow();
  });

  it("loads the agent and model catalog without external files and disables production debug", () => {
    process.env.NODE_ENV = "production";
    process.env.DEBUG = "1";
    const config = loadServiceConfig("/empty-root");
    expect(config.debug).toBe(false);
    expect(config.agent.systemPrompt).toContain("generate_document");
    expect(config.agent.maxIterations).toBe(20);
    expect(config.models.find(model => model.id === "claude-sonnet-4-20250514")?.capabilities?.maxOutputTokens).toBe(8192);
    expect(config.modelCatalog.providerMap["doubao-seedream-5-0-pro"]).toBe("volcengine-seedream");
    expect(config.modelCatalog.llmProtocols?.["gpt-4.1"]).toBe("responses");
  });
});
