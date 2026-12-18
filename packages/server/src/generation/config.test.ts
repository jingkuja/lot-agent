import { afterEach, describe, it, expect, vi } from "vitest";
import { loadGenerationConfig, makeImageProvider, makeVideoProvider, mediaSupportsProgress, type MediaGenerationConfig } from "./config.js";
import {
  OpenAIImagesImageProvider,
  SeedreamImageProvider,
  MockImageGenerationProvider,
  HttpVideoGenerationProvider,
  MockVideoGenerationProvider,
} from "@lot-agent/core";

const imageBase: MediaGenerationConfig = { baseUrl: "https://api.openai.com/v1", apiKey: "", mock: true, adapter: "openai-images", model: "gpt-image-1.5", modelId: "gpt-image-1.5" };
const videoBase: MediaGenerationConfig = { baseUrl: "https://ark.cn-beijing.volces.com/api/v3", apiKey: "", mock: true, adapter: "volcengine-seedance", model: "doubao-seedance-2-0", modelId: "doubao-seedance-2-0" };

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("loadGenerationConfig", () => {
  it("uses the configured image and video presets independently", () => {
    vi.stubEnv("OPENAI_IMAGE_BASE_URL", "https://images.example/v1");
    vi.stubEnv("SEEDANCE_BASE_URL", "https://video.example/api/v3");
    vi.stubEnv("IMAGE_GEN_API_KEY", "image");
    vi.stubEnv("VIDEO_GEN_API_KEY", "video");
    vi.stubEnv("ARK_API_KEY", "ark");
    const cfg = loadGenerationConfig();
    expect(cfg.image).toEqual({ ...imageBase, baseUrl: "https://images.example/v1", apiKey: "image", mock: false });
    expect(cfg.video).toEqual({ ...videoBase, baseUrl: "https://video.example/api/v3", apiKey: "video", mock: false });
  });

  it("never borrows the chat endpoint or its credentials for a media provider", () => {
    vi.stubEnv("OPENAI_BASE_URL", "https://chat.example/v1");
    vi.stubEnv("OPENAI_API_KEY", "chat");
    for (const key of ["IMAGE_GEN_API_KEY", "VIDEO_GEN_API_KEY", "ARK_API_KEY", "OPENAI_IMAGE_BASE_URL", "SEEDANCE_BASE_URL"]) {
      vi.stubEnv(key, "");
    }
    const cfg = loadGenerationConfig();
    expect(cfg.image).toEqual({ ...imageBase, mock: false });
    expect(cfg.video).toEqual({ ...videoBase, mock: false });
    vi.stubEnv("ARK_API_KEY", "ark");
    expect(loadGenerationConfig().video.apiKey).toBe("ark");
  });
});

describe("makeImageProvider", () => {
  it("mock:true → MockImageGenerationProvider", () => {
    expect(makeImageProvider(imageBase)).toBeInstanceOf(MockImageGenerationProvider);
  });
  it("mock:false + key + openai-images adapter → OpenAIImagesImageProvider", () => {
    expect(makeImageProvider({ ...imageBase, mock: false, apiKey: "k", adapter: "openai-images" })).toBeInstanceOf(OpenAIImagesImageProvider);
  });
  it("mock:false + key + volcengine-seedream adapter → SeedreamImageProvider", () => {
    expect(makeImageProvider({
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "k",
      mock: false,
      adapter: "volcengine-seedream",
      model: "doubao-seedream-5-0-pro",
      modelId: "doubao-seedream-5-0-pro",
    })).toBeInstanceOf(SeedreamImageProvider);
  });
  it("keeps the former chat-completions adapter as an OpenAI Images alias", () => {
    expect(makeImageProvider({ ...imageBase, mock: false, apiKey: "k", adapter: "chat-completions" })).toBeInstanceOf(OpenAIImagesImageProvider);
  });
  it("mock:false + no key → falls back to mock", () => {
    expect(makeImageProvider({ ...imageBase, mock: false, apiKey: "" })).toBeInstanceOf(MockImageGenerationProvider);
  });
});

describe("mediaSupportsProgress", () => {
  it("synchronous OpenAI Images / Seedream providers report no progress", () => {
    expect(mediaSupportsProgress({ ...imageBase, mock: false, apiKey: "k", adapter: "openai-images" })).toBe(false);
    expect(mediaSupportsProgress({ ...imageBase, mock: false, apiKey: "k", adapter: "volcengine-seedream" })).toBe(false);
  });
  it("async create→poll video provider reports progress", () => {
    expect(mediaSupportsProgress({ ...videoBase, mock: false, apiKey: "k", adapter: "volcengine-seedance" })).toBe(true);
  });
  it("mock provider ramps progress, so it reports progress even for a sync adapter", () => {
    expect(mediaSupportsProgress({ ...imageBase, mock: true, adapter: "openai-images" })).toBe(true);
    expect(mediaSupportsProgress({ ...imageBase, mock: false, apiKey: "", adapter: "openai-images" })).toBe(true);
  });
});

describe("makeVideoProvider", () => {
  it("mock:true → MockVideoGenerationProvider", () => {
    expect(makeVideoProvider(videoBase)).toBeInstanceOf(MockVideoGenerationProvider);
  });
  it("mock:false + key → HttpVideoGenerationProvider", () => {
    expect(makeVideoProvider({ ...videoBase, mock: false, apiKey: "k" })).toBeInstanceOf(HttpVideoGenerationProvider);
  });
  it("mock:false + no key → falls back to mock", () => {
    expect(makeVideoProvider({ ...videoBase, mock: false, apiKey: "" })).toBeInstanceOf(MockVideoGenerationProvider);
  });
});
