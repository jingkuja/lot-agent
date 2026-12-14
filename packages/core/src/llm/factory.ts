import type { LLMProvider } from "../types/index.js";
import { OpenAIProvider, type OpenAIProviderConfig } from "./openai.js";
import { OpenAIResponsesProvider } from "./responses.js";
import { AnthropicProvider, type AnthropicProviderConfig } from "./anthropic.js";
import { GeminiProvider, type GeminiProviderConfig } from "./gemini.js";

export type ProviderType = "openai" | "anthropic" | "gemini";

export interface LLMConfig {
  default: ProviderType;
  openai: OpenAIProviderConfig;
  anthropic: AnthropicProviderConfig;
  gemini?: GeminiProviderConfig;
}

export function createLLMProvider(
  config: LLMConfig,
  override?: ProviderType
): LLMProvider {
  const type = override ?? config.default;

  switch (type) {
    case "openai":
      if (!config.openai.apiKey) throw new Error("OpenAI API key is required");
      return config.openai.protocol === "responses" ? new OpenAIResponsesProvider(config.openai) : new OpenAIProvider(config.openai);
    case "anthropic":
      if (!config.anthropic.apiKey)
        throw new Error("Anthropic API key is required");
      return new AnthropicProvider(config.anthropic);
    case "gemini":
      if (!config.gemini?.apiKey)
        throw new Error("Gemini API key is required");
      return new GeminiProvider(config.gemini);
    default:
      throw new Error(`Unknown provider type: ${type}`);
  }
}
