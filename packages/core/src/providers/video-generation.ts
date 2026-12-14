import {
  HttpGenerationClient,
  MockGenerationClient,
  extractVendorError,
  type CreateResult,
  type GenerationCallOptions,
  type PollResult,
  type ReferenceInput,
  type ReferenceMedia,
  type VendorAdapter,
} from "./generation-common.js";

/** Video generation request. Independent from image — carries duration/ratio. */
export interface VideoGenerationRequest {
  prompt: string;
  model?: string;
  size?: string;
  /** Explicit output tier (480p / 720p / 1080p). */
  resolution?: string;
  durationSec?: number;
  ratio?: string;
  quality?: string;
  /** Whether the generated video should contain audio. Reference audio always enables this. */
  generate_audio?: boolean;
  /** Reference images. */
  input_reference?: ReferenceInput;
  /** Reference videos. */
  reference_video?: ReferenceInput;
  /** Reference audio URLs. */
  reference_audio?: ReferenceInput;
  first_frame?: string;
  last_frame?: string;
  /** Explicit multimodal operation for callers that validate the full Seedance request. */
  seedanceReference?: { operation: "reference" | "edit" | "extend"; followsSource: boolean; explicitTaskType: boolean };
  media?: ReferenceMedia[];
}

export interface VideoGenerationProvider {
  create(req: VideoGenerationRequest, options?: GenerationCallOptions): Promise<CreateResult>;
  poll(taskId: string, options?: GenerationCallOptions): Promise<PollResult>;
}

export type VideoVendorAdapter = VendorAdapter<VideoGenerationRequest>;

/** Legacy Seedance video-reference requests use automatic duration and aspect ratio. */
export const SEEDANCE_REFERENCE_VIDEO_DURATION = -1;
export const SEEDANCE_REFERENCE_VIDEO_RATIO = "adaptive";

export function isSeedanceModel(model: string): boolean {
  return model.toLowerCase().includes("seedance");
}

/** Short edge of a tier such as `720p`, `2k`, `4k` or a `WxH` size. */
export function videoTierEdge(value: string | null | undefined): number | undefined {
  const text = (value ?? "").trim().toLowerCase();
  const size = /^(\d+)x(\d+)$/.exec(text);
  if (size) return Math.min(Number(size[1]), Number(size[2]));
  const tier = /^(\d+)p$/.exec(text);
  if (tier) return Number(tier[1]);
  return text === "2k" ? 1440 : text === "4k" ? 2160 : undefined;
}

function toStringList(value: ReferenceInput | undefined): string[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map((v) => v.trim()).filter(Boolean);
}

function hasReferenceVideo(value: ReferenceInput | undefined): boolean {
  return toStringList(value).length > 0;
}

function hasReferenceAudio(value: ReferenceInput | undefined): boolean {
  return toStringList(value).length > 0;
}

function resolveGenerateAudio(req: VideoGenerationRequest): boolean {
  return hasReferenceAudio(req.reference_audio) || req.generate_audio === true;
}

/** Seedance + 参考视频：时长/比例必须跟参考视频走，不能由调用方指定。 */
export function usesSeedanceReferenceVideoAdaptive(
  model: string,
  referenceVideo: ReferenceInput | undefined
): boolean {
  return isSeedanceModel(model) && hasReferenceVideo(referenceVideo);
}

function resolutionFromSize(size?: string): string | undefined {
  const edge = videoTierEdge(size);
  if (!edge) return undefined;
  if (edge <= 480) return "480p";
  if (edge <= 720) return "720p";
  return "1080p";
}

function ratioFromSize(size?: string): string | undefined {
  const matched = /^(\d+)x(\d+)$/.exec(size ?? "");
  if (!matched) return undefined;
  const w = Number(matched[1]);
  const h = Number(matched[2]);
  if (!w || !h) return undefined;
  if (w === h) return "1:1";
  const r = w / h;
  if (Math.abs(r - 16 / 9) < 0.08) return "16:9";
  if (Math.abs(r - 9 / 16) < 0.08) return "9:16";
  if (Math.abs(r - 4 / 3) < 0.08) return "4:3";
  if (Math.abs(r - 3 / 4) < 0.08) return "3:4";
  return undefined;
}

/**
 * Volcengine Ark Seedance official native video generation adapter.
 * Calls `POST {baseUrl}/contents/generations/tasks` and polls
 * `GET {baseUrl}/contents/generations/tasks/{id}`.
 * Base URL should end in `/api/v3` (e.g. `https://ark.cn-beijing.volces.com/api/v3`).
 */
export class VolcSeedanceVideoAdapter implements VideoVendorAdapter {
  createPath(): string {
    return "/contents/generations/tasks";
  }

  pollPath(taskId: string): string {
    return `/contents/generations/tasks/${encodeURIComponent(taskId)}`;
  }

  buildCreateBody(req: VideoGenerationRequest, model: string): unknown {
    const content: Array<Record<string, unknown>> = [];
    if (req.prompt) {
      content.push({ type: "text", text: req.prompt });
    }
    if (req.first_frame) {
      content.push({ type: "image_url", image_url: { url: req.first_frame }, role: "first_frame" });
    }
    if (req.last_frame) {
      content.push({ type: "image_url", image_url: { url: req.last_frame }, role: "last_frame" });
    }
    const imageRefs = req.input_reference
      ? toStringList(req.input_reference)
      : (req.media?.filter((m) => m.type === "reference_image").map((m) => m.url).filter(Boolean) ?? []);
    for (const url of imageRefs) {
      content.push({ type: "image_url", image_url: { url }, role: "reference_image" });
    }
    for (const url of toStringList(req.reference_video)) {
      content.push({ type: "video_url", video_url: { url }, role: "reference_video" });
    }
    for (const url of toStringList(req.reference_audio)) {
      content.push({ type: "audio_url", audio_url: { url }, role: "reference_audio" });
    }

    const reference = req.seedanceReference;
    const adaptive = reference
      ? reference.operation !== "reference"
      : usesSeedanceReferenceVideoAdaptive(model, req.reference_video);
    const followDuration = reference ? reference.followsSource : adaptive;

    const body: Record<string, unknown> = {
      model,
      content,
      generate_audio: resolveGenerateAudio(req),
      watermark: false,
    };

    const resolution = req.resolution ?? resolutionFromSize(req.size);
    if (resolution && !(adaptive && reference)) {
      body.resolution = resolution.toLowerCase();
    }
    if (adaptive) {
      body.ratio = SEEDANCE_REFERENCE_VIDEO_RATIO;
    } else if (req.ratio || ratioFromSize(req.size)) {
      body.ratio = req.ratio ?? ratioFromSize(req.size);
    }
    if (followDuration) {
      body.duration = SEEDANCE_REFERENCE_VIDEO_DURATION;
    } else if (req.durationSec != null) {
      body.duration = req.durationSec;
    }
    if (reference?.explicitTaskType) {
      body.omni_reference_task_type = reference.operation;
    }
    return body;
  }

  parseCreate(json: unknown): CreateResult {
    const j = (json ?? {}) as Record<string, unknown>;
    return {
      taskId: typeof j.id === "string" ? j.id : "",
      status: "queued",
      progress: 0,
    };
  }

  parsePoll(json: unknown): PollResult {
    const j = (json ?? {}) as Record<string, unknown>;
    const status = String(j.status ?? "").toLowerCase();
    const content = (j.content ?? {}) as Record<string, unknown>;
    const errObj = j.error && typeof j.error === "object" ? (j.error as Record<string, unknown>) : undefined;
    const hasError = Boolean(errObj && (errObj.code || errObj.message));
    const vendorErr = hasError ? extractVendorError(j) : undefined;

    if (!status) {
      return {
        status: "failed",
        progress: 0,
        failureUnconfirmed: true,
        error: vendorErr ?? extractVendorError(j) ?? "generation poll returned no status",
      };
    }
    if (status === "pending" || status === "queued") {
      return { status: "queued", progress: 10 };
    }
    if (status === "processing" || status === "running") {
      return { status: "running", progress: 50 };
    }
    if (status === "succeeded" || status === "completed") {
      const url = typeof content.video_url === "string" ? content.video_url : undefined;
      return { status: "completed", progress: 100, url };
    }
    if (status === "failed" || status === "cancelled" || status === "expired") {
      return { status: "failed", progress: 0, error: vendorErr ?? extractVendorError(j) ?? status };
    }
    return { status: "running", progress: 30 };
  }

  isTerminal(status: string): "completed" | "failed" | null {
    const s = status.toLowerCase();
    if (s === "completed" || s === "succeeded") return "completed";
    if (s === "failed" || s === "cancelled" || s === "expired") return "failed";
    return null;
  }
}

/**
 * Custom OpenAI-compatible video endpoint adapter (`POST /videos`, `GET /videos/{id}`).
 */
export class OpenaiVideoAdapter implements VideoVendorAdapter {
  createPath(): string {
    return "/videos";
  }

  pollPath(taskId: string): string {
    return `/videos/${taskId}`;
  }

  buildCreateBody(req: VideoGenerationRequest, model: string): unknown {
    const body: Record<string, unknown> = { model, prompt: req.prompt };
    body.generate_audio = resolveGenerateAudio(req);
    if (req.resolution) body.metadata = { resolution: req.resolution };
    const reference = isSeedanceModel(model) ? req.seedanceReference : undefined;
    const adaptive = reference
      ? reference.operation !== "reference"
      : usesSeedanceReferenceVideoAdaptive(model, req.reference_video);
    const followDuration = reference ? reference.followsSource : adaptive;
    if (followDuration) body.duration = SEEDANCE_REFERENCE_VIDEO_DURATION;
    else if (req.durationSec != null) body.seconds = String(req.durationSec);
    if (adaptive) body.ratio = SEEDANCE_REFERENCE_VIDEO_RATIO;
    else if (req.ratio) body.ratio = req.ratio;
    if (req.size && !(adaptive && reference)) body.size = req.size;
    if (reference?.explicitTaskType) body.omni_reference_task_type = reference.operation;
    if (req.quality) body.quality = req.quality;
    if (req.input_reference) {
      body.input_reference = req.input_reference;
    } else {
      const refs = req.media?.filter((m) => m.type === "reference_image").map((m) => m.url) ?? [];
      if (refs.length) body.input_reference = refs.length === 1 ? refs[0] : refs;
    }
    if (req.reference_video) body.reference_video = req.reference_video;
    if (hasReferenceAudio(req.reference_audio)) body.reference_audio = req.reference_audio;
    if (req.first_frame) body.first_frame = req.first_frame;
    if (req.last_frame) body.last_frame = req.last_frame;
    return body;
  }

  parseCreate(json: unknown): CreateResult {
    const j = (json ?? {}) as Record<string, unknown>;
    return {
      taskId: typeof j.id === "string" ? j.id : typeof j.task_id === "string" ? j.task_id : "",
      status: String(j.status ?? "queued"),
      progress: Number(j.progress ?? 0),
    };
  }

  parsePoll(json: unknown): PollResult {
    const j = (json ?? {}) as Record<string, unknown>;
    const meta = (j.metadata ?? {}) as Record<string, unknown>;
    const status = String(j.status ?? "");
    const vendorErr = extractVendorError(j);
    if (!status) {
      return { status: "failed", progress: 0, failureUnconfirmed: true, error: vendorErr ?? "generation poll returned no status" };
    }
    return {
      status,
      progress: Number(j.progress ?? 0),
      url: typeof meta.url === "string" ? meta.url : undefined,
      error: vendorErr,
    };
  }

  isTerminal(status: string): "completed" | "failed" | null {
    if (status === "completed") return "completed";
    if (status === "failed") return "failed";
    return null;
  }
}

export class HttpVideoGenerationProvider
  extends HttpGenerationClient<VideoGenerationRequest>
  implements VideoGenerationProvider {}

export class MockVideoGenerationProvider
  extends MockGenerationClient<VideoGenerationRequest>
  implements VideoGenerationProvider
{
  constructor(durationMs?: number, now?: () => number) {
    super("video", durationMs, now);
  }
}

export const VIDEO_ADAPTERS: Record<string, () => VideoVendorAdapter> = {
  "volcengine-seedance": () => new VolcSeedanceVideoAdapter(),
  "openai-video": () => new OpenaiVideoAdapter(),
};

export function pickVideoAdapter(name: string): VideoVendorAdapter {
  return (VIDEO_ADAPTERS[name] ?? VIDEO_ADAPTERS["volcengine-seedance"])();
}
