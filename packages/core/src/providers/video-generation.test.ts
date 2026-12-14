import { describe, it, expect, vi, afterEach } from "vitest";
import {
  videoTierEdge,
  VolcSeedanceVideoAdapter,
  OpenaiVideoAdapter,
  HttpVideoGenerationProvider,
  MockVideoGenerationProvider,
  pickVideoAdapter,
  usesSeedanceReferenceVideoAdaptive,
} from "./video-generation.js";

describe("VolcSeedanceVideoAdapter", () => {
  const a = new VolcSeedanceVideoAdapter();

  it("uses Volcengine Ark /contents/generations/tasks create and poll paths", () => {
    expect(a.createPath()).toBe("/contents/generations/tasks");
    expect(a.pollPath("cgt-123")).toBe("/contents/generations/tasks/cgt-123");
  });

  it("builds official content items in order: text, first/last frame, reference image/video/audio", () => {
    const body = a.buildCreateBody(
      {
        prompt: "A scenic sunrise",
        first_frame: "https://cdn.example/f1.png",
        last_frame: "https://cdn.example/f2.png",
        input_reference: ["https://cdn.example/r1.png"],
        reference_audio: ["https://cdn.example/a1.wav"],
        durationSec: 6,
        ratio: "9:16",
        resolution: "720p",
      },
      "doubao-seedance-2-0",
    ) as Record<string, unknown>;

    expect(body).toEqual({
      model: "doubao-seedance-2-0",
      content: [
        { type: "text", text: "A scenic sunrise" },
        { type: "image_url", image_url: { url: "https://cdn.example/f1.png" }, role: "first_frame" },
        { type: "image_url", image_url: { url: "https://cdn.example/f2.png" }, role: "last_frame" },
        { type: "image_url", image_url: { url: "https://cdn.example/r1.png" }, role: "reference_image" },
        { type: "audio_url", audio_url: { url: "https://cdn.example/a1.wav" }, role: "reference_audio" },
      ],
      generate_audio: true,
      watermark: false,
      resolution: "720p",
      ratio: "9:16",
      duration: 6,
    });
  });

  it("applies Seedance reference_video adaptive duration and ratio rules", () => {
    const body = a.buildCreateBody(
      {
        prompt: "follow clip",
        reference_video: "https://cdn.example/ref.mp4",
        durationSec: 8,
        ratio: "16:9",
      },
      "doubao-seedance-2-0",
    ) as Record<string, unknown>;
    expect(body.duration).toBe(-1);
    expect(body.ratio).toBe("adaptive");

    const edit = a.buildCreateBody(
      {
        prompt: "edit",
        reference_video: ["https://cdn.example/ref.mp4"],
        resolution: "1080p",
        seedanceReference: { operation: "edit", followsSource: true, explicitTaskType: true },
      },
      "doubao-seedance-2-5",
    ) as Record<string, unknown>;
    expect(edit).toMatchObject({ duration: -1, ratio: "adaptive", omni_reference_task_type: "edit" });
    expect("resolution" in edit).toBe(false);
  });

  it("parses Volcengine Ark task status and video_url", () => {
    expect(a.parseCreate({ id: "cgt-1" })).toEqual({ taskId: "cgt-1", status: "queued", progress: 0 });
    expect(a.parsePoll({ status: "queued" })).toEqual({ status: "queued", progress: 10 });
    expect(a.parsePoll({ status: "running" })).toEqual({ status: "running", progress: 50 });
    expect(a.parsePoll({ status: "succeeded", content: { video_url: "https://tos.example/out.mp4" } }))
      .toEqual({ status: "completed", progress: 100, url: "https://tos.example/out.mp4" });
    expect(a.isTerminal("succeeded")).toBe("completed");
    expect(a.isTerminal("expired")).toBe("failed");
  });
});

describe("OpenaiVideoAdapter & HttpVideoGenerationProvider", () => {
  const a = new OpenaiVideoAdapter();
  afterEach(() => vi.restoreAllMocks());

  it("posts custom /videos and parses id", () => {
    expect(a.createPath()).toBe("/videos");
    expect(a.pollPath("t1")).toBe("/videos/t1");
    expect(a.parseCreate({ id: "task_9", status: "queued", progress: 0 }))
      .toEqual({ taskId: "task_9", status: "queued", progress: 0 });
  });

  it("polls real-person rejection safely on HttpVideoGenerationProvider", async () => {
    const message = JSON.stringify({ error: { code: "***.PrivacyInformation", message: "may contain real person" } });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ code: "fail_to_fetch_task", message }),
    })) as unknown as typeof fetch);
    const p = new HttpVideoGenerationProvider({
      baseUrl: "https://api/v1",
      apiKey: "k",
      adapter: new OpenaiVideoAdapter(),
      model: "doubao-seedance-2.0",
    });
    const r = await p.poll("task_1");
    expect(r.status).toBe("failed");
    expect(r.realPerson).toBe(true);
    expect(r.error).toContain("REAL_PERSON_REJECTED");
  });
});

describe("MockVideoGenerationProvider & helpers", () => {
  it("fails when prompt contains 'fail' past the halfway mark", async () => {
    let t = 0;
    const p = new MockVideoGenerationProvider(1000, () => t);
    const c = await p.create({ prompt: "please fail" });
    t = 600;
    expect((await p.poll(c.taskId)).status).toBe("failed");
  });

  it("detects Seedance reference video adaptive mode & resolution tiers", () => {
    expect(usesSeedanceReferenceVideoAdaptive("doubao-seedance-2.0", "https://x/r.mp4")).toBe(true);
    expect(usesSeedanceReferenceVideoAdaptive("doubao-seedance-2.0", undefined)).toBe(false);
    expect(videoTierEdge("720p")).toBe(720);
    expect(videoTierEdge("1920x1080")).toBe(1080);
  });

  it("pickVideoAdapter resolves registered adapters and falls back to volcengine-seedance", () => {
    expect(pickVideoAdapter("volcengine-seedance")).toBeInstanceOf(VolcSeedanceVideoAdapter);
    expect(pickVideoAdapter("openai-video")).toBeInstanceOf(OpenaiVideoAdapter);
    expect(pickVideoAdapter("unknown")).toBeInstanceOf(VolcSeedanceVideoAdapter);
  });
});
