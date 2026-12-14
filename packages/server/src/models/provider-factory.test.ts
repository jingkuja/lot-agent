import { afterEach, describe, it, expect, vi } from "vitest";
import {
  GeminiProvider,
  OpenAIProvider,
  OpenAIResponsesProvider,
  OpenAIImagesImageProvider,
  HttpVideoGenerationProvider,
  SeedreamImageProvider,
} from "@lot-agent/core";
import { buildImageProvider, buildLlmProvider, buildVideoProvider, ProviderFactory } from "./provider-factory.js";
import type { ModelCatalogConfig } from "./catalog.js";
import type { MediaGenerationConfig } from "../generation/config.js";
import type { ResolvedModelTarget } from "../model-settings/types.js";

const catalog: ModelCatalogConfig = {
  defaultProvider: { llm: "openai", image: "openai-images", video: "volcengine-seedance" },
  providerMap: {
    "doubao-seedream-5-0-pro": "volcengine-seedream",
    "gpt-image-1.5": "openai-images",
    "doubao-seedance-2-0": "volcengine-seedance",
  },
  pricing: {}, defaultPricing: {
    llm: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
    image: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
    video: { inputPrice: 0, outputPrice: 0, unitPrice: 0 },
  },
};
const media = (): MediaGenerationConfig => ({
  baseUrl: "https://h/v1", apiKey: "", mock: true, adapter: "volcengine-seedance", model: "", modelId: "",
});

const f = new ProviderFactory({
  catalog, llmBaseUrl: "https://h/v1", imageBase: media(), videoBase: media(),
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("ProviderFactory", () => {
  it.each(["claude-opus-5-5", "claude-sonnet-4-20250514"])("sends %s to Anthropic Messages", async modelId => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "test rejection" } }), {
        status: 400, headers: { "Content-Type": "application/json" },
      })
    );
    const factory = new ProviderFactory({
      catalog: { ...catalog, llmProtocols: { [modelId]: "responses" } },
      llmBaseUrl: "https://h/v1", llmFetch: fetcher, imageBase: media(), videoBase: media(),
    });
    await expect(factory.llm(modelId, "user-key").chat([{ role: "user", content: "test" }])[Symbol.asyncIterator]().next()).rejects.toThrow();
    expect(String(fetcher.mock.calls[0][0])).toBe("https://h/v1/messages");
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers);
    expect(headers.get("x-api-key")).toBe("user-key");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).model).toBe(modelId);
  });

  it("honors per-model Responses selection and a per-call override", () => {
    const factory = new ProviderFactory({ catalog: { ...catalog, llmProtocols: { "gpt-4.1": "responses" } }, llmBaseUrl: "https://h/v1", imageBase: media(), videoBase: media() });
    expect(factory.llm("gpt-4.1", "sk-u")).toBeInstanceOf(OpenAIResponsesProvider);
    expect(factory.llm("gpt-4.1", "sk-u", "chat-completions")).toBeInstanceOf(OpenAIProvider);
    expect(factory.llm("gemini-2.5-pro", "sk-u")).toBeInstanceOf(GeminiProvider);
  });

  it("resolves direct adapters for image and video models", () => {
    expect(f.llm("gpt-4.1", "sk-u")).toBeInstanceOf(OpenAIProvider);
    expect(f.image("gpt-image-1.5", "sk-u")).toBeInstanceOf(OpenAIImagesImageProvider);
    expect(f.image("doubao-seedream-5-0-pro", "sk-u")).toBeInstanceOf(SeedreamImageProvider);
    expect(f.video("doubao-seedance-2-0", "sk-u")).toBeInstanceOf(HttpVideoGenerationProvider);
  });
});

describe("direct target builders", () => {
  const baseTarget: Omit<ResolvedModelTarget, "category" | "protocol" | "modelId"> = {
    providerId: "p1",
    displayName: "Provider",
    baseUrl: "https://api.example/v1",
    apiKey: "secret-key",
    extraSecrets: {},
    retryPolicy: "default",
    settings: {},
  };

  it("builds Gemini / OpenAI / Anthropic / Responses LLM providers", () => {
    expect(buildLlmProvider({ ...baseTarget, category: "llm", protocol: "gemini", modelId: "gemini-2.5-pro" })).toBeInstanceOf(GeminiProvider);
    expect(buildLlmProvider({ ...baseTarget, category: "llm", protocol: "openai-responses", modelId: "gpt-4.1" })).toBeInstanceOf(OpenAIResponsesProvider);
    expect(buildLlmProvider({ ...baseTarget, category: "llm", protocol: "openai-chat", modelId: "deepseek-chat" })).toBeInstanceOf(OpenAIProvider);
  });

  it("builds Image / Video providers from protocol", () => {
    expect(buildImageProvider({ ...baseTarget, category: "image", protocol: "volcengine-seedream", modelId: "doubao-seedream-5-0-pro" })).toBeInstanceOf(SeedreamImageProvider);
    expect(buildImageProvider({ ...baseTarget, category: "image", protocol: "openai-images", modelId: "gpt-image-1.5" })).toBeInstanceOf(OpenAIImagesImageProvider);
    expect(buildVideoProvider({ ...baseTarget, category: "video", protocol: "volcengine-seedance", modelId: "doubao-seedance-2-0" })).toBeInstanceOf(HttpVideoGenerationProvider);
    expect(buildVideoProvider({ ...baseTarget, category: "video", protocol: "openai-video", modelId: "sora-2" })).toBeInstanceOf(HttpVideoGenerationProvider);
  });
});
