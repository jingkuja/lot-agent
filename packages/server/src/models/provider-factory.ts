import {
  AnthropicProvider,
  GeminiProvider,
  HttpVideoGenerationProvider,
  OpenAIImagesImageProvider,
  OpenAIProvider,
  OpenAIResponsesProvider,
  OpenaiVideoAdapter,
  SeedreamImageProvider,
  VolcSeedanceVideoAdapter,
  arkApiV3Base,
  isAnthropicModel,
  pickVideoAdapter,
  type ImageGenerationProvider,
  type LLMProvider,
  type VideoGenerationProvider,
} from "@lot-agent/core";
import { makeImageProvider, makeVideoProvider, type MediaGenerationConfig } from "../generation/config.js";
import type { ResolvedModelTarget } from "../model-settings/types.js";
import { resolveProvider, type ModelCatalogConfig } from "./catalog.js";

export interface ProviderFactoryDeps {
  catalog: ModelCatalogConfig;
  llmBaseUrl: string;
  llmProtocol?: "chat-completions" | "responses";
  llmFetch?: typeof fetch;
  imageBase: MediaGenerationConfig;
  videoBase: MediaGenerationConfig;
}

export function buildLlmProvider(target: ResolvedModelTarget, llmFetch?: typeof fetch): LLMProvider {
  const headers = target.settings.customHeaders;
  if (target.protocol === "anthropic-messages") {
    return new AnthropicProvider({
      apiKey: target.apiKey,
      baseUrl: target.baseUrl || undefined,
      model: target.modelId,
      retryPolicy: target.retryPolicy,
      headers,
      fetch: llmFetch,
    });
  }
  if (target.protocol === "gemini") {
    return new GeminiProvider({
      apiKey: target.apiKey,
      baseUrl: target.baseUrl || undefined,
      model: target.modelId,
      apiVersion: target.settings.geminiApiVersion,
      retryPolicy: target.retryPolicy,
      headers,
      fetch: llmFetch,
    });
  }
  if (target.protocol === "openai-responses") {
    return new OpenAIResponsesProvider({
      apiKey: target.apiKey,
      baseUrl: target.baseUrl || undefined,
      model: target.modelId,
      retryPolicy: target.retryPolicy,
      headers,
      fetch: llmFetch,
    });
  }
  return new OpenAIProvider({
    apiKey: target.apiKey,
    baseUrl: target.baseUrl || undefined,
    model: target.modelId,
    retryPolicy: target.retryPolicy,
    headers,
    fetch: llmFetch,
  });
}

export function buildImageProvider(target: ResolvedModelTarget, fetcher?: typeof fetch): ImageGenerationProvider {
  const configuredTimeout = Number(process.env.IMAGE_GEN_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : undefined;
  if (target.protocol === "volcengine-seedream") {
    return new SeedreamImageProvider({
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      model: target.modelId,
      headers: target.settings.customHeaders,
      timeoutMs,
      fetch: fetcher,
    });
  }
  return new OpenAIImagesImageProvider({
    baseUrl: (target.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, ""),
    apiKey: target.apiKey,
    model: target.modelId,
    headers: target.settings.customHeaders,
    editMode: target.settings.openaiEditMode ?? "multipart",
    timeoutMs,
    fetch: fetcher,
  });
}

export function buildVideoProvider(target: ResolvedModelTarget): VideoGenerationProvider {
  if (target.protocol === "openai-video") {
    return new HttpVideoGenerationProvider({
      baseUrl: target.baseUrl.replace(/\/+$/, ""),
      apiKey: target.apiKey,
      headers: target.settings.customHeaders,
      adapter: new OpenaiVideoAdapter(),
      model: target.modelId,
    });
  }
  return new HttpVideoGenerationProvider({
    baseUrl: arkApiV3Base(target.baseUrl),
    apiKey: target.apiKey,
    headers: target.settings.customHeaders,
    adapter: pickVideoAdapter("volcengine-seedance") instanceof VolcSeedanceVideoAdapter
      ? new VolcSeedanceVideoAdapter()
      : pickVideoAdapter("volcengine-seedance"),
    model: target.modelId,
  });
}

/** Legacy env-based provider factory kept as fallback when persistent DB settings are not yet populated. */
export class ProviderFactory {
  constructor(private readonly deps: ProviderFactoryDeps) {}

  llm(modelId: string, apiKey: string, protocol = this.deps.catalog.llmProtocols?.[modelId] ?? this.deps.llmProtocol): LLMProvider {
    const config = { apiKey, baseUrl: this.deps.llmBaseUrl, model: modelId, fetch: this.deps.llmFetch };
    if (isAnthropicModel(modelId)) return new AnthropicProvider(config);
    if (/^gemini-/i.test(modelId)) return new GeminiProvider(config);
    const Provider = protocol === "responses" ? OpenAIResponsesProvider : OpenAIProvider;
    return new Provider(config);
  }

  image(modelId: string, apiKey: string): ImageGenerationProvider {
    const adapter = resolveProvider(this.deps.catalog, modelId, "image");
    return makeImageProvider({ ...this.deps.imageBase, apiKey, model: modelId, mock: false, adapter });
  }

  video(modelId: string, apiKey: string): VideoGenerationProvider {
    const adapter = resolveProvider(this.deps.catalog, modelId, "video");
    return makeVideoProvider({ ...this.deps.videoBase, apiKey, model: modelId, mock: false, adapter });
  }
}
