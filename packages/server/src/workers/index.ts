import { resolveSeedanceReference, seedanceUsesAssetLibrary } from "../volc-assets/references.js";
import { resolve, extname } from "node:path";
import { LocalStorage, fetchPublicBinary, isSeedanceModel, buildExtractionMessages, parseExtraction, applyExtraction } from "@lot-agent/core";
import type { JobControl, JobRecord, LLMConfig } from "@lot-agent/core";
import type { AgentService } from "../services/agent-service.js";
import { makeImageProvider, makeVideoProvider } from "../generation/config.js";
import { IMAGE_REDO_TASK, runGenerationJob, runImageSetRedo, redownloadGenerationJob, type RunJobDeps } from "../generation/run-job.js";
import { outputStorageKey } from "../generation/compose.js";
import { DurableImageProvider, SqliteImageCallStore, imageCallFingerprint } from "../generation/image-receipts.js";
import { resolveMaterialReference } from "../generation/private-materials.js";
import { isInternationalMode } from "../util/locale-mode.js";
import { pickGenModel } from "./gen-provider.js";
import { lastTurn } from "../memory/last-turn.js";
import { UsageMeter } from "../billing/meter.js";
import { makePricingLookup } from "../billing/pricing-lookup.js";
import { GenCache } from "../billing/gen-cache.js";
import { staticPrefix } from "../util/public-base.js";
import { createOptionalFallbackLLM } from "./fallback-llm.js";
import { agentExtension } from "../services/agent-extensions.js";

// Vendor-returned generation URLs are untrusted input (parsed out of a model
// response) — download them defensively: SSRF-guarded (incl. redirect hops),
// time-boxed, and capped so a malicious/misbehaving vendor response can't
// exhaust worker memory. Sizes are generous upper bounds, not typical output.
const IMAGE_MAX_BYTES = 30 * 1024 * 1024; // 30MB
const VIDEO_MAX_BYTES = 300 * 1024 * 1024; // 300MB

// Download time budgets. Videos are far larger than images and come off the
// vendor's CDN over links of unknown speed, so the fetch default (120s) is
// systematically too short for them — a completed generation would then read
// as "download timed out". Give video a generous 5-minute budget; a failure is
// still recoverable via the download-only retry (generation.redownload).
const IMAGE_DOWNLOAD_TIMEOUT_MS = 120_000; // 2min
const VIDEO_DOWNLOAD_TIMEOUT_MS = 5 * 60_000; // 5min

function safeUploadKeyFromUrl(url: string): string | null {
  const prefix = staticPrefix("/static/uploads/");
  if (!url.startsWith(prefix)) return null;
  let key: string;
  try { key = decodeURIComponent(url.slice(prefix.length).split("?")[0]); }
  catch { return null; }
  return key && !/[\\/\u0000-\u001f\u007f]/.test(key) && !key.includes("..") ? key : null;
}

function imageMimeForUpload(key: string, body: Buffer): string | null {
  const ext = extname(key).toLowerCase();
  if (ext === ".png" || body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (ext === ".jpg" || ext === ".jpeg" || (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff)) return "image/jpeg";
  if (ext === ".webp" || body.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (ext === ".gif" || body.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  return null;
}

/** Called after migration. All handlers use the server's database, settings and storage. */
export function registerWorkers(service: AgentService, llmConfig: LLMConfig, data: string): void {
  const {
    db, jobQueue: queue, usageMeter: meter, memoryAdapter: memAdapter, modelSettings,
    modelRegistry, modelCatalog, providerFactory, generationConfig: genConfig, uploadStorage,
  } = service;
  const storage = new LocalStorage(resolve(data, "assets"), staticPrefix("/static/assets"));
  const cache = new GenCache(db.pool);
  const videoMeter = new UsageMeter(db, makePricingLookup((id) => modelRegistry.getConfig(id), modelCatalog, "video"));

  /**
   * Resolve a provider url (http(s) or data:) to bytes + mime, enforcing
   * `maxBytes` either way: `data:` URLs are decoded then length-checked (the
   * decode itself is bounded by the base64 already being in memory as part
   * of the vendor's poll response); http(s) URLs go through the SSRF-guarded,
   * streaming `fetchPublicBinary` so an oversized/malicious response is
   * aborted before it is fully buffered.
   */
  async function urlToBytes(
    url: string,
    maxBytes: number,
    opts: { signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<{ body: Buffer; mime: string }> {
    if (url.startsWith("data:")) {
      const [head, b64] = url.slice(5).split(",", 2);
      const mime = head.split(";")[0] || "application/octet-stream";
      const body = Buffer.from(b64, "base64");
      if (body.byteLength > maxBytes) {
        throw new Error(`download exceeds maxBytes (${body.byteLength} > ${maxBytes})`);
      }
      return { body, mime };
    }
    // Image-edit references are normally uploads from this app. Read them
    // directly instead of requiring a public HTTP address (and without routing
    // the worker through its own SSRF-protected HTTP client).
    const uploadKey = safeUploadKeyFromUrl(url);
    if (uploadKey) {
      const body = await uploadStorage.get(uploadKey);
      const mime = imageMimeForUpload(uploadKey, body);
      if (!mime) throw new Error("uploaded edit reference is not a supported image");
      if (body.byteLength > maxBytes) {
        throw new Error(`download exceeds maxBytes (${body.byteLength} > ${maxBytes})`);
      }
      return { body, mime };
    }
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`unsupported protocol: ${parsed.protocol}`);
    }
    return fetchPublicBinary(url, { maxBytes, signal: opts.signal, timeoutMs: opts.timeoutMs });
  }

  /** Map a mime to a stored-file extension. */
  const extFor = (mime: string) =>
    mime.includes("svg") ? "svg" : mime.includes("mp4") ? "mp4" : mime.includes("png") ? "png" : mime.split("/")[1] ?? "bin";

  // Build job deps per task: the provider is bound to the owning user's api_key
  // and the task's selected model (falling back to the media type's configured
  // default). Billing stays on the configured, statically-priced modelId; the
  // selected model drives the actual generation and the per-model cache key.
  type MediaJob = JobRecord<Record<string, unknown>>;
  const genDeps = async (mediaType: "image" | "video", job: MediaJob, { signal, heartbeat }: JobControl): Promise<RunJobDeps> => {
    // Downloading a result still works if the user has removed the model since the original render.
    const downloadOnly = job.type === "generation.redownload";
    const base = mediaType === "image" ? genConfig.image : genConfig.video;
    const maxBytes = mediaType === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES;
    const downloadTimeoutMs = mediaType === "image" ? IMAGE_DOWNLOAD_TIMEOUT_MS : VIDEO_DOWNLOAD_TIMEOUT_MS;
    const requestedModel = pickGenModel(mediaType, job.input, base.modelId);
    const providerId = typeof job.input.providerId === "string" ? job.input.providerId : undefined;
    const dynamicResolved = downloadOnly ? null : mediaType === "image"
      ? await modelSettings.resolveImageProvider(requestedModel, true, providerId)
      : await modelSettings.resolveVideoProvider(requestedModel, "video_default", true, providerId);
    const model = dynamicResolved?.target.modelId ?? requestedModel;
    const apiKey = downloadOnly ? "" : dynamicResolved?.target.apiKey || (await db.getUserApiKey(job.userId)) || "";
    const provider = dynamicResolved
      ? dynamicResolved.provider
      : apiKey
        ? mediaType === "image"
          ? providerFactory.image(model, apiKey)
          : providerFactory.video(model, apiKey)
        : mediaType === "image"
          ? makeImageProvider(base)
          : makeVideoProvider(base);
    const volcAssetConfig = !downloadOnly && mediaType === "video" && isSeedanceModel(model)
      ? await modelSettings.resolveVolcAssetConfig()
      : null;
    const resolveSeedanceMedia = mediaType === "video" && isSeedanceModel(model)
      && Boolean(volcAssetConfig?.enabled && seedanceUsesAssetLibrary(true));
    const receipts = new SqliteImageCallStore(db.pool, resolve(data, "image-receipts"), job.userId, job.id);
    const durable = mediaType === "image" && Boolean(dynamicResolved || apiKey || (!base.mock && base.apiKey));
    const fingerprintCred = JSON.stringify([
      dynamicResolved?.target.baseUrl ?? base.baseUrl,
      apiKey || base.apiKey,
      isInternationalMode(),
    ]);
    return {
      provider: durable ? new DurableImageProvider(provider, receipts,
        imageCallFingerprint(job.input, model, fingerprintCred)) : provider,
      hasImageReceipts: durable ? async () => !!await receipts.get(0) : undefined,
      hasImageReceipt: durable ? async (slot) => !!await receipts.get(slot) : undefined,
      resolveReferenceUrl: (url) => resolveSeedanceMedia
        ? resolveSeedanceReference(db, job.userId, url, signal)
        : resolveMaterialReference(db, job.userId, url),
      storage,
      db,
      meter: mediaType === "video" ? videoMeter : meter,
      cache,
      updateProgress: (taskId, progress) => queue.updateProgress(taskId, progress),
      readOwnOutput: async (url) => {
        const key = outputStorageKey(url);
        const asset = key ? await db.getGeneratedByStorageKey(key) : null;
        if (!key || !asset || asset.user_id !== job.userId) throw new Error("set reference is not the owner's stored image");
        const body = await storage.get(key);
        const mime = imageMimeForUpload(key, body);
        if (!mime) throw new Error("set reference is not a supported image");
        return { body, mime };
      },
      urlToBytes: async (url, o) => url.startsWith("image-receipt:") ? receipts.read(url)
        : urlToBytes(await resolveMaterialReference(db, job.userId, url), maxBytes, { ...o, timeoutMs: downloadTimeoutMs }),
      extFor,
      modelId: mediaType === "video" ? model : base.modelId,
      vendorModel: model,
      signal,
      heartbeat,
    };
  };

  // A per-job utility model takes precedence over the environment fallback.
  const fallbackExtractModelId =
    llmConfig.default === "openai" ? llmConfig.openai.model : llmConfig.anthropic.model;

  queue.process("image.generate", async (job: MediaJob, ctl) => {
    return runGenerationJob(await genDeps("image", job, ctl), job, "image");
  }, { resumable: true });
  // 重做 / 补齐 on a finished image set: the redone images go back into the same message.
  queue.process(IMAGE_REDO_TASK, async (job: MediaJob, ctl) => {
    return runImageSetRedo(await genDeps("image", job, ctl), job);
  }, { resumable: true });
  queue.process("video.generate", async (job: MediaJob, ctl) => {
    return runGenerationJob(await genDeps("video", job, ctl), job, "video");
  }, { resumable: true });

  // Download-only retry: the vendor generation already succeeded but pulling
  // the media into our storage failed (e.g. slow CDN → download timed out).
  // The job carries `sourceUrl` + `mediaType`; we re-fetch that url with the
  // owning user's deps and finalize, without re-calling / re-billing the vendor.
  queue.process("generation.redownload", async (job: MediaJob, ctl) => {
    const mediaType = job.input.mediaType === "image" ? "image" : "video";
    return redownloadGenerationJob(await genDeps(mediaType, job, ctl), job, mediaType);
  }, { resumable: true });

  // Register memory.extract handler — runs a cheap LLM to pull durable user
  // facts/preferences from the latest turn and persist them. Best-effort.
  queue.process("memory.extract", async (job, { signal }) => {
    const { conversationId, modelId, providerId } = job.input as { conversationId: string; modelId?: string; providerId?: string };
    const userId = job.userId;

    const conversation = await db.getConversation(conversationId);
    if (!conversation || conversation.user_id !== userId || agentExtension(conversation.agent_id)?.disableUserMemory) {
      await queue.updateProgress(job.id, 100);
      return { upserts: 0, deletes: 0 };
    }

    const messages = await db.getMessages(conversationId);
    const turn = lastTurn(messages);
    if (!turn) {
      await queue.updateProgress(job.id, 100);
      return { upserts: 0, deletes: 0 };
    }

    const existing = await memAdapter.list(userId);

    const dynamicLlm = await modelSettings.resolveLlmProvider({
      modelId, providerId,
      scene: "llm_utility",
      allowSceneFallback: true,
    });
    const apiKey = dynamicLlm ? null : await db.getUserApiKey(userId);
    const extractLlm = dynamicLlm
      ? dynamicLlm.llm
      : apiKey && modelId
        ? providerFactory.llm(modelId, apiKey)
        : createOptionalFallbackLLM(llmConfig);
    const extractModelId = dynamicLlm
      ? dynamicLlm.target.modelId
      : apiKey && modelId ? modelId : fallbackExtractModelId;
    if (!extractLlm) {
      console.warn(
        `[memory.extract] skipped task ${job.id}: no user or fallback LLM API key`
      );
      await queue.updateProgress(job.id, 100);
      return { upserts: 0, deletes: 0 };
    }

    let raw = "";
    let inputTokens = 0;
    let outputTokens = 0;
    for await (const chunk of extractLlm.chat(buildExtractionMessages(turn, existing), undefined, { signal })) {
      if (chunk.type === "text") raw += chunk.content ?? "";
      if (chunk.type === "done" && chunk.usage) {
        inputTokens = chunk.usage.promptTokens;
        outputTokens = chunk.usage.completionTokens;
      }
    }

    signal.throwIfAborted();
    const ext = parseExtraction(raw);
    await applyExtraction(memAdapter, userId, ext);

    if (inputTokens + outputTokens > 0) {
      try {
        await meter.record({
          userId,
          taskId: job.id,
          modelId: extractModelId,
          usage: { inputCount: inputTokens, outputCount: outputTokens },
        });
      } catch (err) {
        console.warn("[memory.extract] meter failed:", err);
      }
    }

    await queue.updateProgress(job.id, 100);
    return { upserts: ext.upserts.length, deletes: ext.deletes.length };
  });
}
