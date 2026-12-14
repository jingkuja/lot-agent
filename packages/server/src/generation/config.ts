import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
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

interface RawMedia {
  model?: string;
  modelId?: string;
  baseUrl?: string;
  adapter?: string;
  mock?: boolean;
}
interface RawGeneration {
  baseUrl?: string;
  adapter?: string;
  mock?: boolean;
  image?: RawMedia;
  video?: RawMedia;
}

export async function loadGenerationConfig(rootDir: string): Promise<GenerationConfig> {
  const raw = JSON.parse(await readFile(resolve(rootDir, "config/default.json"), "utf-8")) as {
    generation?: RawGeneration;
  };
  const g = raw.generation ?? {};
  const sharedBaseUrl = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  const sharedAdapter = g.adapter ?? "volcengine-seedance";
  const sharedMock = g.mock ?? true;
  const sharedKey = process.env.OPENAI_API_KEY ?? "";

  const merge = (m: RawMedia | undefined, defaultModelId: string, keyEnv: string, fallbackAdapter: string): MediaGenerationConfig => ({
    baseUrl: sharedBaseUrl,
    adapter: m?.adapter ?? fallbackAdapter,
    mock: m?.mock ?? sharedMock,
    apiKey: process.env[keyEnv] || sharedKey,
    model: m?.model ?? "",
    modelId: m?.modelId ?? defaultModelId,
  });

  return {
    image: merge(g.image, "gpt-image-1.5", "IMAGE_GEN_API_KEY", "openai-images"),
    video: merge(g.video, "doubao-seedance-2-0", "VIDEO_GEN_API_KEY", sharedAdapter),
  };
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
