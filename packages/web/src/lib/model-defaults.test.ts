import { describe, it, expect } from "vitest";
import { EMPTY_SELECTED, fillModelDefaults, groupForKind, resolveImageSelection, resolveLlmSelection } from "./model-defaults.js";
import type { CatalogModel } from "./model-filter.js";

const m = (id: string, type: CatalogModel["type"]): CatalogModel => ({ id, type, provider: "p" });

const catalog = {
  llm: [m("gpt-a", "llm"), m("gpt-b", "llm")],
  image: [m("wanx-standard", "image"), m("gpt-image-2.5-flare", "image"), m("gpt-image-2.5-sunburst", "image")],
  video: [] as CatalogModel[],
};

describe("fillModelDefaults", () => {
  it("defaults to the server's first model without overriding a user pick", () => {
    const orderedCatalog = { ...catalog, llm: [m("kimi-k3.1-pro", "llm"), m("gpt-a", "llm"), m("claude-opus-4.1", "llm")] };
    expect(fillModelDefaults(EMPTY_SELECTED, orderedCatalog).llm).toBe("kimi-k3.1-pro");
    expect(fillModelDefaults({ ...EMPTY_SELECTED, llm: "gpt-a" }, orderedCatalog).llm).toBe("gpt-a");
    expect(resolveLlmSelection(null, orderedCatalog.llm)).toBe("kimi-k3.1-pro");
    expect(resolveLlmSelection("gpt-a", orderedCatalog.llm)).toBe("gpt-a");
  });
  it("fills null slots with each group's first model id", () => {
    expect(fillModelDefaults(EMPTY_SELECTED, catalog)).toEqual({
      llm: "gpt-a",
      image: "gpt-image-2.5-flare",
      video: null,
    });
  });

  it("preserves existing picks", () => {
    const prev = { llm: "gpt-b", image: "gpt-image-2.5-sunburst", video: null };
    expect(fillModelDefaults(prev, catalog)).toEqual({
      llm: "gpt-b",
      image: "gpt-image-2.5-sunburst",
      video: null,
    });
  });

  it("replaces a hidden image pick with the visible default", () => {
    const prev = { llm: null, image: "wanx-standard", video: null };
    expect(fillModelDefaults(prev, catalog).image).toBe("gpt-image-2.5-flare");
  });

  it("is a no-op on an empty catalog", () => {
    const empty = { llm: [], image: [], video: [] };
    expect(fillModelDefaults(EMPTY_SELECTED, empty)).toEqual(EMPTY_SELECTED);
  });
});

describe("resolveImageSelection", () => {
  it.each(["linqu-image", "lingqu-image"])("starts with 默认 and retains an explicit %s selection", (id) => {
    const available = [m(id, "image"), ...catalog.image];
    expect(resolveImageSelection(null, available)).toBe("gpt-image-2.5-flare");
    expect(resolveImageSelection(id, available)).toBe(id);
    expect(resolveImageSelection(null, [m(id, "image"), m("gpt-image-2", "image")])).toBe("gpt-image-2");
  });

  it("keeps a visible image pick", () => {
    expect(resolveImageSelection("gpt-image-2.5-sunburst", catalog.image)).toBe("gpt-image-2.5-sunburst");
  });

  it("falls back to gpt-image-2 when 2.5 models are missing", () => {
    expect(resolveImageSelection(null, [m("gpt-image-2", "image")])).toBe("gpt-image-2");
  });

  it("returns null when none of the allowed image models exist", () => {
    expect(resolveImageSelection("wanx-standard", [m("wanx-standard", "image")])).toBeNull();
  });

  it("selects newly configured GPT Image 1.5 or Seedream models", () => {
    const models = [m("gpt-image-1.5", "image"), m("doubao-seedream-5-0-pro", "image")];
    expect(resolveImageSelection(null, models)).toBe("gpt-image-1.5");
    expect(resolveImageSelection("doubao-seedream-5-0-pro", models)).toBe("doubao-seedream-5-0-pro");
  });
});

describe("resolveLlmSelection", () => {
  it("keeps the persisted model when it is still in the catalog", () => {
    expect(resolveLlmSelection("gpt-b", catalog.llm)).toBe("gpt-b");
  });

  it("falls back to the first model when the persisted model is gone (e.g. after switching API key)", () => {
    expect(resolveLlmSelection("old-model", catalog.llm)).toBe("gpt-a");
  });

  it("falls back to the first model for a brand-new conversation (null persisted)", () => {
    expect(resolveLlmSelection(null, catalog.llm)).toBe("gpt-a");
  });

  it("returns null when the catalog is empty", () => {
    expect(resolveLlmSelection("gpt-a", [])).toBeNull();
    expect(resolveLlmSelection(null, [])).toBeNull();
  });
});

describe("groupForKind", () => {
  it("maps image/video kinds to their group and everything else to llm", () => {
    expect(groupForKind("image")).toBe("image");
    expect(groupForKind("video")).toBe("video");
    expect(groupForKind("general")).toBe("llm");
    expect(groupForKind("copywriting")).toBe("llm");
    expect(groupForKind(undefined)).toBe("llm");
  });
});
