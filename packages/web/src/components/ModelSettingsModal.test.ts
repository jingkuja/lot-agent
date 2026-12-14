// @vitest-environment happy-dom
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type ModelSettingsSnapshot, type PublicModelProvider } from "../api/client.js";
import { LanguageProvider } from "../i18n/index.js";
import { ModelSettingsModal } from "./ModelSettingsModal.js";

let root: Root | undefined;

function buildSnapshot(): ModelSettingsSnapshot {
  const presets: ModelSettingsSnapshot["presets"] = [
    {
      id: "openai",
      category: "llm",
      displayName: "OpenAI",
      description: "OpenAI Official",
      protocol: "openai-responses",
      supportedProtocols: ["openai-responses", "openai-chat"],
      defaultBaseUrl: "https://api.openai.com/v1",
      baseUrlEnv: "OPENAI_BASE_URL",
      apiKeyEnv: "OPENAI_API_KEY",
      defaultModels: [{ id: "gpt-4.1", label: "GPT-4.1", enabled: true, role: "chat" }],
    },
    {
      id: "volcengine-seedream",
      category: "image",
      displayName: "火山方舟 Seedream",
      description: "Ark Seedream",
      protocol: "volcengine-seedream",
      supportedProtocols: ["volcengine-seedream"],
      defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      defaultModels: [{ id: "doubao-seedream-5-0-pro", label: "Seedream 5.0", enabled: true, role: "image" }],
    },
    {
      id: "volcengine-seedance",
      category: "video",
      displayName: "火山方舟 Seedance",
      description: "Ark Seedance",
      protocol: "volcengine-seedance",
      supportedProtocols: ["volcengine-seedance"],
      defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      defaultModels: [{ id: "doubao-seedance-2-0", label: "Seedance 2.0", enabled: true, role: "video" }],
      supportsVolcAssets: true,
    },
  ];

  const openaiSaved: PublicModelProvider = {
    id: "openai",
    category: "llm",
    kind: "preset",
    presetId: "openai",
    displayName: "OpenAI",
    protocol: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    hasApiKey: true,
    maskedApiKey: "sk-12345••••9999",
    hasAccessKey: false,
    maskedAccessKey: "",
    hasSecretKey: false,
    maskedSecretKey: "",
    retryPolicy: "default",
    models: [{ id: "gpt-4.1", label: "GPT-4.1", enabled: true, role: "chat" }],
    settings: {},
    enabled: true,
    sortOrder: 0,
  };

  return {
    presets,
    providers: [openaiSaved],
    defaults: {
      llm_default: { providerId: "openai", modelId: "gpt-4.1" },
      llm_utility: { providerId: null, modelId: "" },
      image_default: { providerId: null, modelId: "" },
      video_default: { providerId: null, modelId: "" },
    },
  };
}

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ModelSettingsModal", () => {
  it("loads 4 categories, switches presets, tests connection, creates custom API, and updates defaults", async () => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(api, "getProductLinks").mockResolvedValue({ globle: 0, webUrl: "" });

    let snap = buildSnapshot();
    const getSpy = vi.spyOn(api, "getModelSettings").mockImplementation(async () => snap);
    const upsertSpy = vi.spyOn(api, "upsertModelProvider").mockImplementation(async (id, body) => {
      const updated: PublicModelProvider = {
        ...snap.providers[0],
        id,
        category: body.category ?? "image",
        displayName: body.displayName ?? id,
        protocol: body.protocol ?? "volcengine-seedream",
        baseUrl: body.baseUrl ?? "",
        hasApiKey: true,
        maskedApiKey: "ark-new••••0001",
        models: body.models ?? [],
      };
      snap = { ...snap, providers: [snap.providers[0], updated] };
      return { provider: updated };
    });
    const testSpy = vi.spyOn(api, "testModelProvider").mockResolvedValue({
      ok: true,
      latencyMs: 42,
      message: "连接测试成功",
    });
    const createSpy = vi.spyOn(api, "createModelProvider").mockImplementation(async (body) => {
      const created: PublicModelProvider = {
        id: body.id,
        category: body.category,
        kind: "custom",
        presetId: null,
        displayName: body.displayName,
        protocol: body.protocol,
        baseUrl: body.baseUrl,
        hasApiKey: true,
        maskedApiKey: "sk-cust••••1111",
        hasAccessKey: false,
        maskedAccessKey: "",
        hasSecretKey: false,
        maskedSecretKey: "",
        retryPolicy: body.retryPolicy ?? "default",
        models: body.models ?? [],
        settings: body.settings ?? {},
        enabled: true,
        sortOrder: 99,
      };
      snap = { ...snap, providers: [...snap.providers, created] };
      return { provider: created };
    });
    const defaultsSpy = vi.spyOn(api, "updateModelDefaults").mockImplementation(async (patch) => {
      snap = { ...snap, defaults: { ...snap.defaults, ...patch } };
      return { defaults: snap.defaults };
    });
    const onSaved = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(LanguageProvider, {
          children: createElement(ModelSettingsModal, {
            modelCatalog: { llm: [], image: [], video: [] },
            onSaved,
            onClose: vi.fn(),
          }),
        }),
      );
    });

    expect(getSpy).toHaveBeenCalled();
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, "").trim())).toEqual([
      "LLM", "图片模型", "视频模型",
    ]);
    // Shows masked key hint on saved OpenAI provider
    expect(document.body.textContent).toContain("使用已保存的 API key。");

    // Switch to Image category & save Seedream key
    await act(async () => {
      tabs[1].click();
    });
    const keyInput = document.querySelector<HTMLInputElement>("#ms-api-key")!;
    act(() => setInputValue(keyInput, "ark-secret-0001"));

    const testBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "测试连接")!;
    await act(async () => {
      testBtn.click();
    });
    expect(testSpy).toHaveBeenCalled();
    expect(document.body.textContent).toContain("连接测试成功");

    const saveBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "保存配置")!;
    await act(async () => {
      saveBtn.click();
    });
    expect(upsertSpy).toHaveBeenCalledWith("volcengine-seedream", expect.objectContaining({
      apiKey: "ark-secret-0001",
    }));
    expect(onSaved).toHaveBeenCalled();

    // Update default image model binding
    const defaultSelect = document.querySelector<HTMLSelectElement>('.ms-default-row select')!;
    await act(async () => {
      defaultSelect.value = "volcengine-seedream::doubao-seedream-5-0-pro";
      defaultSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(defaultsSpy).toHaveBeenCalledWith({
      image_default: { providerId: "volcengine-seedream", modelId: "doubao-seedream-5-0-pro" },
    });

    // Switch back to LLM and create a Custom Model API
    await act(async () => {
      tabs[0].click();
    });
    const customModeBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "自定义模型 API")!;
    await act(async () => {
      customModeBtn.click();
    });
    act(() => {
      setInputValue(document.querySelector("#ms-custom-id")!, "acme-gateway");
      setInputValue(document.querySelector("#ms-custom-name")!, "Acme Gateway");
      setInputValue(document.querySelector("#ms-custom-url")!, "https://gateway.example/v1");
      setInputValue(document.querySelector("#ms-custom-key")!, "sk-acme-123");
      setInputValue(document.querySelector<HTMLInputElement>(".ms-catalog-id")!, "custom-llm");
    });
    const addBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "添加自定义模型 API")!;
    await act(async () => {
      addBtn.click();
    });
    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
      id: "acme-gateway",
      category: "llm",
      baseUrl: "https://gateway.example/v1",
      apiKey: "sk-acme-123",
    }));
  });
});
