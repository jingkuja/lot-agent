import {
  arkApiV3Base,
  HttpVideoGenerationProvider,
  MockImageGenerationProvider,
  MockVideoGenerationProvider,
  OpenAIImagesImageProvider,
  pickVideoAdapter,
  SeedreamImageProvider,
  type ImageGenerationProvider,
  type VideoGenerationProvider,
} from "@lot-agent/core";
import { findPreset, resolvePresetBaseUrl, resolvePresetEnvKey } from "../model-settings/presets.js";

export interface MediaGenerationConfig {
  baseUrl: string;
  apiKey: string;
  mock: boolean;
  adapter: string;
  model: string;
  modelId: string;
}

export interface GenerationConfig {
  image: MediaGenerationConfig;
  video: MediaGenerationConfig;
}

function mediaDefaults(id: "openai-image" | "volcengine-seedance"): MediaGenerationConfig {
  const preset = findPreset(id);
  const model = preset?.defaultModels.find(entry => entry.enabled)?.id;
  if (!preset || !model) throw new Error(`Missing default model for ${id}`);
  return {
    baseUrl: resolvePresetBaseUrl(preset),
    apiKey: resolvePresetEnvKey(preset),
    adapter: preset.protocol,
    model,
    modelId: model,
    mock: false,
  };
}

export function loadGenerationConfig(): GenerationConfig {
  return { image: mediaDefaults("openai-image"), video: mediaDefaults("volcengine-seedance") };
}

export function makeImageProvider(cfg: MediaGenerationConfig): ImageGenerationProvider {
  if (cfg.mock || !cfg.apiKey) return new MockImageGenerationProvider();
  const configuredTimeout = Number(process.env.IMAGE_GEN_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : undefined;
  if (cfg.adapter === "volcengine-seedream" || cfg.model.toLowerCase().includes("seedream")) {
    return new SeedreamImageProvider({
      timeoutMs,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
    });
  }
  return new OpenAIImagesImageProvider({
    timeoutMs,
    baseUrl: cfg.baseUrl.replace(/\/+$/, ""),
    apiKey: cfg.apiKey,
    model: cfg.model,
  });
}

export function mediaSupportsProgress(cfg: MediaGenerationConfig): boolean {
  if (cfg.mock || !cfg.apiKey) return true;
  return !["openai-images", "chat-completions", "volcengine-seedream"].includes(cfg.adapter);
}

export function makeVideoProvider(cfg: MediaGenerationConfig): VideoGenerationProvider {
  if (cfg.mock || !cfg.apiKey) return new MockVideoGenerationProvider();
  const baseUrl = cfg.adapter === "volcengine-seedance"
    ? arkApiV3Base(cfg.baseUrl)
    : cfg.baseUrl.replace(/\/+$/, "");
  return new HttpVideoGenerationProvider({
    baseUrl,
    apiKey: cfg.apiKey,
    adapter: pickVideoAdapter(cfg.adapter),
    model: cfg.model,
  });
}
