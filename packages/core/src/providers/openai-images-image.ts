import { randomUUID } from "node:crypto";
import { extractVendorError, isRealPersonRejection, type CreateResult, type PollResult, type GenerationCallOptions } from "./generation-common.js";
import { ProviderError } from "./provider-error.js";
import type { ImageGenerationProvider, ImageGenerationRequest } from "./image-generation.js";
import { gatewayRequestId } from "../llm/gateway-request-id.js";
import { fetchPublicBinary } from "../tools/net-fetch.js";

/**
 * Turn synchronous Images API responses into sources understood by
 * the generation worker. `url` values are downloaded as-is; `b64_json` values
 * become data URLs, which the worker already decodes and stores locally.
 */
export function extractImageUrls(response: unknown): string[] {
  if (!response || typeof response !== "object") return [];
  const data = (response as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const urls: string[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const { url, b64_json: b64Json } = item as { url?: unknown; b64_json?: unknown };
    if (typeof url === "string" && url.trim()) {
      urls.push(url.trim());
      continue;
    }
    if (typeof b64Json === "string" && b64Json.trim()) {
      const value = b64Json.trim();
      urls.push(value.startsWith("data:") ? value : `data:image/png;base64,${value}`);
    }
  }
  return urls;
}

export interface OpenAIImagesImageOpts {
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  model: string;
  timeoutMs?: number;
  editMode?: "multipart" | "json";
  fetch?: typeof fetch;
}

/** Keep a well-formed `WxH` size as-is. Malformed values fall back to the
 * square default so a missing/stale client size still produces a request. */
export function normalizeImageSize(size?: string): string {
  const matched = /^(\d+)x(\d+)$/.exec(size ?? "");
  if (!matched) return "1024x1024";
  const width = Number(matched[1]);
  const height = Number(matched[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return "1024x1024";
  }
  return `${width}x${height}`;
}

export const MAX_IMAGE_EDIT_REFERENCES = 5;
const MAX_EDIT_IMAGE_BYTES = 25 * 1024 * 1024;

function extForMime(mime: string): string {
  const sub = mime.toLowerCase().split("/")[1]?.split(";")[0]?.trim();
  if (sub === "jpeg") return "jpg";
  if (sub === "png" || sub === "webp" || sub === "gif") return sub;
  return "png";
}

async function resolveEditImageBytes(
  url: string,
  signal: AbortSignal,
  fetcher?: typeof fetch,
): Promise<{ body: Buffer; mime: string }> {
  const dataMatch = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(url.trim());
  if (dataMatch) {
    return { body: Buffer.from(dataMatch[2], "base64"), mime: dataMatch[1].toLowerCase() };
  }
  if (/^https?:\/\//i.test(url.trim())) {
    return fetchPublicBinary(url.trim(), { maxBytes: MAX_EDIT_IMAGE_BYTES, signal, fetchImpl: fetcher });
  }
  throw new Error("image edit reference must be a data URL or HTTP(S) URL");
}

/**
 * Synchronous provider for OpenAI-compatible Images API. Text-only
 * requests use `/images/generations`; requests with reference images use
 * `/images/edits` (official multipart/form-data by default, or JSON when `editMode: "json"`).
 */
export class OpenAIImagesImageProvider implements ImageGenerationProvider {
  constructor(private opts: OpenAIImagesImageOpts) {}

  async create(req: ImageGenerationRequest, options?: GenerationCallOptions): Promise<CreateResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 15 * 60_000);
    timer.unref?.();
    const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    try {
      signal.throwIfAborted();
      return await this.request(req, signal);
    } finally { clearTimeout(timer); }
  }

  private async request(req: ImageGenerationRequest, signal: AbortSignal): Promise<CreateResult> {
    const model = req.model ?? this.opts.model;
    const references = req.media ?? [];
    if (references.length > MAX_IMAGE_EDIT_REFERENCES) {
      throw new Error(`image editing supports at most ${MAX_IMAGE_EDIT_REFERENCES} reference images`);
    }
    const hasReferences = references.length > 0;
    const size = normalizeImageSize(req.size);
    const endpoint = hasReferences ? "/images/edits" : "/images/generations";
    const base = this.opts.baseUrl.replace(/\/+$/, "");
    const fetcher = this.opts.fetch ?? fetch;
    const headers: Record<string, string> = {
      ...this.opts.headers,
      Authorization: `Bearer ${this.opts.apiKey}`,
    };
    let payload: NonNullable<RequestInit["body"]>;

    if (hasReferences && this.opts.editMode !== "json") {
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", req.prompt);
      form.append("size", size);
      if (req.n != null) form.append("n", String(req.n));
      if (req.quality) form.append("quality", req.quality);
      const fieldName = references.length === 1 ? "image" : "image[]";
      for (const [index, item] of references.entries()) {
        const { body, mime } = await resolveEditImageBytes(item.url, signal, this.opts.fetch);
        const blob = new Blob([new Uint8Array(body)], { type: mime });
        form.append(fieldName, blob, `image-${index + 1}.${extForMime(mime)}`);
      }
      payload = form;
    } else {
      const body: Record<string, unknown> = hasReferences
        ? { model, image: references.map((item) => item.url), prompt: req.prompt }
        : { model, prompt: req.prompt };
      body.size = size;
      if (req.n != null) body.n = req.n;
      if (req.quality) body.quality = req.quality;
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    console.log("[images] request", JSON.stringify({ endpoint, model, size, quality: req.quality, n: req.n }));
    const res = await fetcher(`${base}${endpoint}`, {
      method: "POST",
      headers,
      body: payload,
      signal,
      redirect: "error",
    });
    const trace = res.headers ? gatewayRequestId(res.headers) : undefined;
    const requestId = trace === this.opts.apiKey ? undefined : trace;
    const text = await res.text().catch(() => {
      throw Object.assign(new Error("image generation failed: response body interrupted"), { gatewayRequestId: requestId });
    });
    if (!res.ok) {
      let diagnostic: string | undefined;
      try { diagnostic = extractVendorError(JSON.parse(text) as Record<string, unknown>, "create"); }
      catch {
        if (isRealPersonRejection(text)) {
          diagnostic = new ProviderError("generation", "create", "REAL_PERSON_REJECTED", { httpStatus: res.status }).message;
        }
      }
      const error = new Error(diagnostic ?? `image generation failed: HTTP ${res.status}`);
      Object.assign(error, { httpStatus: res.status, gatewayRequestId: requestId });
      throw error;
    }

    let response: unknown;
    try {
      response = JSON.parse(text);
    } catch {
      throw Object.assign(new Error("image generation failed: response is not JSON"), { gatewayRequestId: requestId });
    }
    const urls = extractImageUrls(response);
    if (!urls.length) {
      throw Object.assign(new Error("image generation failed: no image url or b64_json in response"), { gatewayRequestId: requestId });
    }

    const taskId = `images_${randomUUID()}`;
    return {
      taskId,
      status: "completed",
      progress: 100,
      result: { status: "completed", progress: 100, url: urls[0], urls },
      ...(requestId ? { gatewayRequestId: requestId } : {}),
    };
  }

  async poll(_taskId: string): Promise<PollResult> {
    return { status: "failed", progress: 0, failureUnconfirmed: true, error: "IMAGE_RESULT_UNKNOWN" };
  }
}
