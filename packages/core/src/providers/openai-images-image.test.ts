import { afterEach, describe, expect, it, vi } from "vitest";
import { extractImageUrls, normalizeImageSize, OpenAIImagesImageProvider } from "./openai-images-image.js";

describe("extractImageUrls", () => {
  it("uses response URLs directly", () => {
    expect(extractImageUrls({ data: [{ url: "https://images.example/cat.png" }] })).toEqual([
      "https://images.example/cat.png",
    ]);
  });

  it("turns b64_json responses into PNG data URLs", () => {
    expect(extractImageUrls({ data: [{ b64_json: "aGVsbG8=" }] })).toEqual([
      "data:image/png;base64,aGVsbG8=",
    ]);
  });

  it("keeps every returned image and ignores malformed entries", () => {
    expect(extractImageUrls({ data: [null, {}, { url: "https://x/a.png" }, { b64_json: "YmJi" }] })).toEqual([
      "https://x/a.png",
      "data:image/png;base64,YmJi",
    ]);
  });
});

describe("normalizeImageSize", () => {
  it("defaults to the highest standard square resolution", () => {
    expect(normalizeImageSize()).toBe("1024x1024");
    expect(normalizeImageSize("invalid")).toBe("1024x1024");
  });

  it("passes through well-formed sizes including the 1536px presets", () => {
    expect(normalizeImageSize("1536x1024")).toBe("1536x1024");
    expect(normalizeImageSize("1024x1536")).toBe("1024x1536");
    expect(normalizeImageSize("1280x720")).toBe("1280x720");
    expect(normalizeImageSize("768x1024")).toBe("768x1024");
  });
});

describe("OpenAIImagesImageProvider", () => {
  afterEach(() => vi.restoreAllMocks());

  const okResponse = (data: unknown) => ({ ok: true, text: async () => JSON.stringify(data) });

  it("uses /images/generations for text-only requests", async () => {
    const fetchMock = vi.fn(async () => okResponse({ data: [{ url: "https://x/y.png" }] }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "gpt-image-1.5" });

    await provider.create({ prompt: "生成一只猫", size: "1024x1024", n: 1, quality: "high" });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api/v1/images/generations");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer k", "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual({
      model: "gpt-image-1.5",
      prompt: "生成一只猫",
      size: "1024x1024",
      n: 1,
      quality: "high",
    });
  });

  it("sends multipart/form-data to /images/edits by default with image for 1 reference and image[] for multiple", async () => {
    const fetchMock = vi.fn(async () => okResponse({ data: [{ url: "https://x/y.png" }] }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "gpt-image-1.5" });

    await provider.create({
      prompt: "改成水彩画",
      size: "1024x1024",
      n: 1,
      media: [{ type: "reference_image", url: "data:image/png;base64,YQ==" }],
    });
    const [url1, init1] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url1).toBe("https://api/v1/images/edits");
    expect(init1.body).toBeInstanceOf(FormData);
    const form1 = init1.body as FormData;
    expect(form1.get("model")).toBe("gpt-image-1.5");
    expect(form1.get("prompt")).toBe("改成水彩画");
    expect(form1.getAll("image")).toHaveLength(1);
    expect((init1.headers as Record<string, string>)["Content-Type"]).toBeUndefined();

    await provider.create({
      prompt: "融合作画",
      media: [
        { type: "reference_image", url: "data:image/jpeg;base64,YQ==" },
        { type: "reference_image", url: "data:image/png;base64,Yg==" },
      ],
    });
    const form2 = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form2.getAll("image[]")).toHaveLength(2);
  });

  it("supports legacy JSON /images/edits when editMode is json", async () => {
    const fetchMock = vi.fn(async () => okResponse({ data: [{ url: "https://x/y.png" }] }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({
      baseUrl: "https://api/v1",
      apiKey: "k",
      model: "gpt-image-2",
      editMode: "json",
    });

    await provider.create({
      prompt: "改成水彩画",
      size: "1024x1024",
      n: 1,
      media: [{ type: "reference_image", url: "data:image/png;base64,YQ==" }],
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api/v1/images/edits");
    expect(JSON.parse(init.body as string)).toEqual({
      model: "gpt-image-2",
      image: ["data:image/png;base64,YQ=="],
      prompt: "改成水彩画",
      size: "1024x1024",
      n: 1,
    });
  });

  it("rejects more than five reference images instead of silently dropping extras", async () => {
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "gpt-image-1.5" });
    await expect(provider.create({
      prompt: "改图",
      media: Array.from({ length: 6 }, (_, i) => ({
        type: "reference_image" as const,
        url: `data:image/png;base64,${i}`,
      })),
    })).rejects.toThrow(/at most 5 reference images/i);
  });

  it("returns b64_json output as a data URL for the existing server-side downloader", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse({ data: [{ b64_json: "aGVsbG8=" }] })) as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "m" });

    const created = await provider.create({ prompt: "cat" });
    expect(created.result).toMatchObject({
      status: "completed",
      progress: 100,
      url: "data:image/png;base64,aGVsbG8=",
      urls: ["data:image/png;base64,aGVsbG8="],
    });
  });

  it("reports HTTP failure without exposing an unstructured response body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, text: async () => "boom" })) as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "m" });
    await expect(provider.create({ prompt: "cat" })).rejects.toThrow("image generation failed: HTTP 500");
  });

  it("hides private image and prompt echoes while keeping a validation reason", async () => {
    const prompt = "private portrait scene";
    const image = "data:image/png;base64,cHJpdmF0ZS1pbWFnZQ==";
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ message: `Invalid image: ${image}; ${prompt}; private-key` }),
    })) as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "private-key", model: "m" });
    const error = await provider.create({ prompt, media: [{ type: "reference_image", url: image }] })
      .then((): never => { throw new Error("expected failure"); }, (e: Error) => e);
    expect(error.message).toContain("TASK_FAILED");
    for (const privateValue of [prompt, image, "private-key"]) expect(error.message).not.toContain(privateValue);
  });

  it("classifies a safety-system refusal without copying its message", async () => {
    const body = { error: { code: "moderation_blocked", type: "image_generation_user_error", message: "rejected by safety" } };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, text: async () => JSON.stringify(body) })) as unknown as typeof fetch);
    const provider = new OpenAIImagesImageProvider({ baseUrl: "https://api/v1", apiKey: "k", model: "m" });
    const error = await provider.create({ prompt: "toy" })
      .then((): never => { throw new Error("expected failure"); }, (e: Error) => e);
    expect(error.message).toContain("CONTENT_BLOCKED");
    expect(error.message).not.toContain("rejected by safety");
  });
});
