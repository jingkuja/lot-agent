import { randomUUID } from "node:crypto";
import { gatewayRequestId } from "../llm/gateway-request-id.js";
import {
  arkApiV3Base,
  extractVendorError,
  isRealPersonRejection,
  type CreateResult,
  type GenerationCallOptions,
  type PollResult,
} from "./generation-common.js";
import type { ImageGenerationProvider, ImageGenerationRequest } from "./image-generation.js";
import { extractImageUrls, normalizeImageSize } from "./openai-images-image.js";
import { ProviderError } from "./provider-error.js";

export interface SeedreamImageOpts {
  baseUrl?: string;
  apiKey: string;
  headers?: Record<string, string>;
  model: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const SEEDREAM_TIERS = new Set(["1K", "2K", "4K"]);

export function normalizeSeedreamSize(size?: string): string {
  const trimmed = (size ?? "").trim();
  const upper = trimmed.toUpperCase();
  if (SEEDREAM_TIERS.has(upper)) return upper;
  return normalizeImageSize(trimmed);
}

/** Volcengine Ark Seedream native image provider (`/api/v3/images/generations`).
 * Handles both text-to-image and multi-reference image generation without OpenAI-only fields. */
export class SeedreamImageProvider implements ImageGenerationProvider {
  constructor(private readonly opts: SeedreamImageOpts) {}

  async create(req: ImageGenerationRequest, options?: GenerationCallOptions): Promise<CreateResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 15 * 60_000);
    timer.unref?.();
    const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    try {
      signal.throwIfAborted();
      return await this.request(req, signal);
    } finally {
      clearTimeout(timer);
    }
  }

  private async request(req: ImageGenerationRequest, signal: AbortSignal): Promise<CreateResult> {
    const model = req.model ?? this.opts.model;
    const refs = (req.media ?? []).map((item) => item.url).filter(Boolean);
    const body: Record<string, unknown> = {
      model,
      prompt: req.prompt,
      size: normalizeSeedreamSize(req.size),
      response_format: "url",
      stream: false,
      watermark: false,
    };
    if (req.n != null) body.n = req.n;
    if (refs.length === 1) body.image = refs[0];
    else if (refs.length > 1) body.image = refs;

    const url = `${arkApiV3Base(this.opts.baseUrl)}/images/generations`;
    const fetcher = this.opts.fetch ?? fetch;
    const res = await fetcher(url, {
      method: "POST",
      headers: {
        ...this.opts.headers,
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${this.opts.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
      redirect: "error",
    });

    const trace = res.headers ? gatewayRequestId(res.headers) : undefined;
    const requestId = trace === this.opts.apiKey ? undefined : trace;
    const text = await res.text().catch(() => {
      throw Object.assign(new Error("seedream image failed: response body interrupted"), { gatewayRequestId: requestId });
    });

    if (!res.ok) {
      let diagnostic: string | undefined;
      try {
        diagnostic = extractVendorError(JSON.parse(text) as Record<string, unknown>, "create");
      } catch {
        if (isRealPersonRejection(text)) {
          diagnostic = new ProviderError("generation", "create", "REAL_PERSON_REJECTED", { httpStatus: res.status }).message;
        }
      }
      const error = new Error(diagnostic ?? `seedream image failed: HTTP ${res.status}`);
      Object.assign(error, { httpStatus: res.status, gatewayRequestId: requestId });
      throw error;
    }

    let response: unknown;
    try {
      response = JSON.parse(text);
    } catch {
      throw Object.assign(new Error("seedream image failed: response is not JSON"), { gatewayRequestId: requestId });
    }
    if (response && typeof response === "object" && (response as { error?: unknown }).error) {
      const msg = extractVendorError(response as Record<string, unknown>, "create");
      throw Object.assign(new Error(msg ?? "seedream image failed"), { httpStatus: res.status, gatewayRequestId: requestId });
    }
    const urls = extractImageUrls(response);
    if (!urls.length) {
      throw Object.assign(new Error("seedream image failed: no image url or b64_json in response"), { gatewayRequestId: requestId });
    }

    const taskId = `seedream_${randomUUID()}`;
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
