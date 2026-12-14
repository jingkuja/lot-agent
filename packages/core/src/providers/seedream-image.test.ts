import { afterEach, describe, expect, it, vi } from "vitest";
import { SeedreamImageProvider, normalizeSeedreamSize } from "./seedream-image.js";

describe("normalizeSeedreamSize", () => {
  it("keeps 1K/2K/4K tiers and WxH pixel sizes", () => {
    expect(normalizeSeedreamSize("2k")).toBe("2K");
    expect(normalizeSeedreamSize("1024x1536")).toBe("1024x1536");
    expect(normalizeSeedreamSize(undefined)).toBe("1024x1024");
  });
});

describe("SeedreamImageProvider", () => {
  afterEach(() => vi.restoreAllMocks());

  it("posts to /api/v3/images/generations with watermark:false and strips OpenAI quality", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ url: "https://tos.example/seedream.png" }] }));
    const provider = new SeedreamImageProvider({
      baseUrl: "https://ark.cn-beijing.volces.com",
      apiKey: "ark-key",
      model: "doubao-seedream-5-0-pro",
      fetch: fetcher,
    });

    const res = await provider.create({
      prompt: "一杯冰美式",
      size: "2K",
      quality: "high",
      n: 1,
    });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://ark.cn-beijing.volces.com/api/v3/images/generations");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer ark-key");
    const sent = JSON.parse(String(init?.body));
    expect(sent).toEqual({
      model: "doubao-seedream-5-0-pro",
      prompt: "一杯冰美式",
      size: "2K",
      response_format: "url",
      stream: false,
      watermark: false,
      n: 1,
    });
    expect("quality" in sent).toBe(false);
    expect(res.result).toMatchObject({
      status: "completed",
      url: "https://tos.example/seedream.png",
      urls: ["https://tos.example/seedream.png"],
    });
  });

  it("sends single string or array in image field on /images/generations for reference images", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [{ b64_json: "AQID" }] }));
    const provider = new SeedreamImageProvider({
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "ark-key",
      model: "doubao-seedream-5-0-pro",
      fetch: fetcher,
    });

    await provider.create({
      prompt: "参考生成",
      media: [{ type: "reference_image", url: "data:image/png;base64,YQ==" }],
    });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).image).toBe("data:image/png;base64,YQ==");

    await provider.create({
      prompt: "多图融合",
      media: [
        { type: "reference_image", url: "data:image/png;base64,YQ==" },
        { type: "reference_image", url: "https://cdn.example/b.png" },
      ],
    });
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).image).toEqual([
      "data:image/png;base64,YQ==",
      "https://cdn.example/b.png",
    ]);
  });

  it("masks private error echoes on failure", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ message: "invalid ark-secret-key data:image/png" }), { status: 400 }));
    const provider = new SeedreamImageProvider({
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      apiKey: "ark-secret-key",
      model: "doubao-seedream-5-0-pro",
      fetch: fetcher,
    });
    const err = await provider.create({ prompt: "cat" }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("TASK_FAILED");
    expect((err as Error).message).not.toContain("ark-secret-key");
  });
});
