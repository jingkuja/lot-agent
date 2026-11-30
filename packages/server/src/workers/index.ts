import { KnowledgeFacts } from "../knowledge/profile/repository.js";
import { FactAwareMemory } from "../knowledge/profile/memory.js";
import "../load-env.js";
import { resolveSeedanceReference, seedanceUsesAssetLibrary } from "../volc-assets/references.js";
import { resolve, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { DB } from "../db/database.js";
import { createRedisConnection } from "../jobs/redis.js";
import { BullmqJobQueue } from "../jobs/bullmq-queue.js";
import { calcCost } from "@lot-agent/core";
import { LocalStorage, fetchPublicBinary, isSeedanceModel } from "@lot-agent/core";
import type { ModelConfig } from "@lot-agent/core";
import {
  PgMemoryAdapter,
  buildExtractionMessages,
  parseExtraction,
  applyExtraction,
} from "@lot-agent/core";
import { loadLlmConfig } from "../config.js";
import { loadGenerationConfig, loadKlingVoiceConfig, makeKlingVoiceProvider, makeImageProvider, makeVideoProvider } from "../generation/config.js";
import { IMAGE_REDO_TASK, runGenerationJob, runImageSetRedo, redownloadGenerationJob, type RunJobDeps } from "../generation/run-job.js";
import { outputStorageKey } from "../generation/compose.js";
import { GenerationError } from "../generation/errors.js";
import { initializePosterFonts } from "../generation/poster-render.js";
import { DurableImageProvider, PgImageCallStore, imageCallFingerprint } from "../generation/image-receipts.js";
import { runMarketingVideo } from "../marketing-video/run.js";
import { runDigitalPresenter } from "../digital-presenter/run.js";
import {
  COMIC_IMAGE_TASK, COMIC_RENDER_TASK, COMIC_VIDEO_TASK, comicQueueLimits, DIGITAL_PRESENTER_TASK, marketingQueueLimits, workerPoolIssue,
} from "../jobs/task-queues.js";
import { runComicRender } from "../comic-drama/render-worker.js";
import { startComicTempCleanup } from "../comic-drama/temp-cleanup.js";
import { createComicDirectorExtension } from "../comic-drama/director-agent.js";
import { createComicDirectorLlmResolver, createComicDirectorModelPolicy } from "../comic-drama/director-model.js";
import { PgComicDirector } from "../comic-drama/director-repository.js";
import { KlingVoicePreparation } from "../generation/kling-voices.js";
import { resolveImageReferenceUrl, resolveMaterialReference } from "../generation/private-materials.js";
import { PgKlingVoiceStore } from "../generation/kling-voice-store.js";
import { ProviderFactory } from "../models/provider-factory.js";
import type { ModelCatalogConfig } from "../models/catalog.js";
import { TokenhubClient } from "../tokenhub/client.js";
import { pickGenModel } from "./gen-provider.js";
import { lastTurn } from "../memory/last-turn.js";
import { UsageMeter } from "../billing/meter.js";
import { makePricingLookup } from "../billing/pricing-lookup.js";
import { GenCache } from "../billing/gen-cache.js";
import { staticPrefix } from "../util/public-base.js";
import { createOptionalFallbackLLM } from "./fallback-llm.js";
import { agentExtension, registerAgentExtension } from "../services/agent-extensions.js";
import { createDigitalEmployeeExtension } from "../digital-employee/agent.js";
import { registerDigitalEmployeeWorkerJobs } from "../digital-employee/jobs.js";
import { parseIsolated } from "../knowledge/ingestion/parser-process.js";
import { createUserOcr, OCR_MAX_TOKENS, OCR_MODEL } from "../knowledge/ingestion/ocr.js";
import { PRODUCT_DOCUMENT_IMAGE_LIMIT } from "../digital-employee/product-document-service.js";
import { createOwnerLlmResolver } from "../digital-employee/runtime.js";
import { internationalModelsEnabled } from "../tokenhub/model-access.js";
import { PgComicLibrary } from "../comic-drama/library-repository.js";
import { ComicMediaLibrary } from "../comic-drama/media-library.js";
import { runComicImageGeneration } from "../comic-drama/generation-worker.js";
import { runComicVideoGeneration } from "../comic-drama/video-worker.js";
import { createComicVideoCreditCheck } from "../comic-drama/credit-check.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Worker file is at {src,dist}/workers/index.js → repo root is 4 levels up
// (one deeper than server's index.js, which sits at {src,dist}/index.js).
const ROOT = resolve(__dirname, "../../../..");
const ASSETS_DIR = resolve(ROOT, "data/assets");
const UPLOADS_DIR = resolve(ROOT, "data/uploads");
const storage = new LocalStorage(ASSETS_DIR, staticPrefix("/static/assets"));
const uploadStorage = new LocalStorage(UPLOADS_DIR, staticPrefix("/static/uploads"));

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

/** Connections of this worker's PG pool (PG_POOL_MAX, default 20). */
function workerPoolMax() {
  const max = Number(process.env.PG_POOL_MAX ?? 20);
  if (!Number.isInteger(max) || max < 4 || max > 200) throw new Error("PG_POOL_MAX must be an integer 4–200");
  return max;
}

/** Rendering and filtering pictures takes longer than reading text. Each picture read has its own limit. */
const PRODUCT_PARSE_TIMEOUT_MS = 60_000;

async function main() {
  initializePosterFonts();
  const pgPassword = process.env.PG_PASSWORD;
  if (!pgPassword) throw new Error("PG_PASSWORD is required");
  if (process.env.NEW_API_MANAGED_KEYS === "1" && !process.env.SECRET_MASTER_KEY) {
    throw new Error("managed New API mode requires SECRET_MASTER_KEY in worker");
  }

  const db = new DB({
    host: process.env.PG_HOST ?? "localhost",
    port: Number(process.env.PG_PORT) || 5432,
    user: process.env.PG_USER ?? "postgres",
    password: pgPassword,
    database: process.env.PG_DATABASE ?? "lot",
    max: workerPoolMax(),
  });
  const marketingLimits = marketingQueueLimits();
  const comicLimits = comicQueueLimits();
  const poolIssue = workerPoolIssue(marketingLimits, comicLimits, workerPoolMax());
  if (poolIssue) throw new Error(poolIssue);

  // The worker intentionally does NOT run migrations: schema is owned and
  // migrated by the server process (see DB.migrate / agent-service.ts). The
  // worker just uses the pool created in the DB constructor, so the two
  // processes stay independent at startup — no duplicate, no concurrent DDL,
  // no dependency on the server having migrated first.

  const conn = createRedisConnection(process.env.REDIS_URL);
  const queue = new BullmqJobQueue(db, conn, marketingLimits, comicLimits);
  const stopComicTempCleanup = startComicTempCleanup({ mediaRoot: resolve(ROOT, "data/comic-drama") });

  // Load model pricing from config
  const configPath = resolve(ROOT, "config/default.json");
  const rawConfig = JSON.parse(await readFile(configPath, "utf-8")) as {
    models?: ModelConfig[];
    modelCatalog: ModelCatalogConfig;
  };
  const models: ModelConfig[] = rawConfig.models ?? [];
  const modelMap = new Map(models.map((m) => [m.id, m]));
  const modelCatalog = rawConfig.modelCatalog;

  // Shares the same static-then-catalog pricing resolution as the server's
  // chat path (agent-service.ts) — otherwise a dynamic tokenhub model id
  // (e.g. memory.extract running on the triggering turn's model) is unknown
  // to `modelMap` and its usage silently goes unmetered (#18).
  const pricing = makePricingLookup((id) => modelMap.get(id), modelCatalog);
  const ocrPricing = pricing(OCR_MODEL);
  const meter = new UsageMeter(db, pricing);
  const cache = new GenCache(conn);

  const genConfig = await loadGenerationConfig(ROOT);
  const llmConfig = await loadLlmConfig(ROOT);
  const klingVoiceConfig = loadKlingVoiceConfig();
  const imageProvider = makeImageProvider(genConfig.image);
  const videoProvider = makeVideoProvider(genConfig.video);
  // Per-user provider factory: generation calls use the owning user's api_key.
  const providerFactory = new ProviderFactory({
    catalog: modelCatalog,
    llmBaseUrl: llmConfig.openai.baseUrl ?? genConfig.image.baseUrl,
    llmProtocol: llmConfig.openai.protocol,
    imageBase: genConfig.image,
    videoBase: genConfig.video,
  });
  const tokenhub = new TokenhubClient(
    process.env.TOKENHUB_BASE_URL ?? "https://tokenhub.todoucloud.com/api/agent-market",
    undefined,
    process.env.NEW_API_AGENT_KEY ?? "",
    process.env.NEW_API_INTERNAL_BASE_URL,
  );
  const managedKeysEnabled = process.env.DEBUG !== "1" || process.env.NEW_API_MANAGED_KEYS === "1";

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
  const genDeps = async (
    mediaType: "image" | "video",
    job: { id: string; userId: string; input: Record<string, unknown> },
    signal?: AbortSignal,
    heartbeat?: () => void,
  ): Promise<RunJobDeps> => {
    const base = mediaType === "image" ? genConfig.image : genConfig.video;
    const maxBytes = mediaType === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES;
    const downloadTimeoutMs = mediaType === "image" ? IMAGE_DOWNLOAD_TIMEOUT_MS : VIDEO_DOWNLOAD_TIMEOUT_MS;
    const model = pickGenModel(mediaType, job.input, base.modelId);
    const apiKey = (await db.getUserApiKey(job.userId, managedKeysEnabled)) ?? "";
    if (!apiKey && (managedKeysEnabled || job.input.requireUserModelKey === true || job.input.featureScope)) {
      throw new GenerationError("MODEL_AUTH_REQUIRED", "数字员工生成任务缺少用户 TokenHub key");
    }
    const provider = apiKey
      ? mediaType === "image"
        ? providerFactory.image(model, apiKey)
        : providerFactory.video(model, apiKey)
      : mediaType === "image"
        ? imageProvider
        : videoProvider;
    const realVideo = mediaType === "video" && !!(apiKey || (!base.mock && base.apiKey));
    const resolveSeedanceMedia = mediaType === "video" && isSeedanceModel(model) && (apiKey || !seedanceUsesAssetLibrary());
    const receipts = new PgImageCallStore(db.pool, resolve(ROOT, "data/image-receipts"), job.userId, job.id);
    const durable = mediaType === "image" && !!(apiKey || (!base.mock && base.apiKey));
    return {
      provider: durable ? new DurableImageProvider(provider, receipts,
        imageCallFingerprint(job.input, model, JSON.stringify([base.baseUrl, apiKey || base.apiKey, internationalModelsEnabled()]))) : provider,
      hasImageReceipts: durable ? async () => !!await receipts.get(0) : undefined,
      hasImageReceipt: durable ? async (slot) => !!await receipts.get(slot) : undefined,
      resolveReferenceUrl: (url) => resolveSeedanceMedia
        ? resolveSeedanceReference(db, job.userId, url, signal)
        : resolveMaterialReference(db, job.userId, url),
      resolveImageReferenceUrl: (url) => resolveImageReferenceUrl(db, job.userId, url),
      prepareKlingVoices: realVideo
        ? async (input) => {
            const voices = new KlingVoicePreparation({
              provider: makeKlingVoiceProvider(klingVoiceConfig),
              store: new PgKlingVoiceStore(db.pool),
              // Only the dedicated voice service credential enters its fingerprint.
              credentialScope: JSON.stringify([klingVoiceConfig.baseUrl, klingVoiceConfig.apiKey]),
            });
            return voices.prepare(input);
          }
        : async ({ referenceAudio }) => typeof referenceAudio === "string"
          ? "mock-voice-1" : referenceAudio.map((_, index) => `mock-voice-${index + 1}`),
      storage,
      db,
      meter: mediaType === "video"
        ? new UsageMeter(db, makePricingLookup((id) => modelMap.get(id), modelCatalog, "video"))
        : meter,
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

  // Background memory extraction deps. There's no shared/startup LLM here:
  // each job builds its provider from the triggering turn's own modelId +
  // the owning user's tokenhub key, same as chat/title generation — falling
  // back to the env-configured LLM only when either is unavailable (e.g. a
  // user without a tokenhub key, or an older queued job with no modelId).
  const fallbackExtractLlm = createOptionalFallbackLLM(llmConfig);
  const fallbackExtractModelId =
    llmConfig.default === "openai" ? llmConfig.openai.model : llmConfig.anthropic.model;
  const memAdapter = new PgMemoryAdapter(db.pool);
  await memAdapter.init();

  const resolveOwnerLlm = createOwnerLlmResolver({
    db,
    managedKeysEnabled,
    listLlmModels: async (_userId, apiKey) => (await tokenhub.listModels(apiKey)).llm,
    llm: (modelId, apiKey) => providerFactory.llm(modelId, apiKey),
  });
  registerAgentExtension(createDigitalEmployeeExtension({ resolveModel: resolveOwnerLlm }));
  const comicDirectorModels = createComicDirectorModelPolicy();
  const resolveComicDirectorLlm = createComicDirectorLlmResolver({
    getUserApiKey: (userId, managed) => db.getUserApiKey(userId, managed),
    managedKeysEnabled,
    listLlmModels: async (_userId, apiKey) => (await tokenhub.listModels(apiKey)).llm,
    llm: (modelId, apiKey) => providerFactory.llm(modelId, apiKey),
  }, comicDirectorModels);
  registerAgentExtension(createComicDirectorExtension(new PgComicDirector(db.pool), resolveComicDirectorLlm, process.env.COMIC_DRAMA_FACTORY === "1"));
  registerDigitalEmployeeWorkerJobs({
    queue, db, adviceLlm: { resolveLlm: resolveOwnerLlm, recordUsage: (input) => meter.record(input), english: internationalModelsEnabled() },
    checkQuota: (userId, estimatedCost) => meter.checkQuota(userId, estimatedCost),
    parseProductDocument: ({ storageKey, mime, userId, taskId }, signal, remember) => {
      const recognize = createUserOcr({
        db, meter, ownerId: userId, taskId: taskId ?? "", baseUrl: llmConfig.openai.baseUrl ?? genConfig.image.baseUrl,
        estimatedCost: ocrPricing ? calcCost(ocrPricing, { inputCount: 4096, outputCount: OCR_MAX_TOKENS }) : 0,
      });
      return parseIsolated(
        resolve(dirname(process.argv[1]), `knowledge-parser.${process.argv[1].endsWith(".ts") ? "ts" : "js"}`),
        {
          mime: mime.startsWith("text/") || mime === "application/json" ? "text/plain" : mime,
          path: resolve(UPLOADS_DIR, storageKey),
          readImages: { maxImages: PRODUCT_DOCUMENT_IMAGE_LIMIT },
        },
        signal, PRODUCT_PARSE_TIMEOUT_MS,
        (image, ocrSignal) => remember ? remember(image, () => recognize(image, ocrSignal)) : recognize(image, ocrSignal),
      );
    },
  });

  queue.process("image.generate", async (job, ctl) => {
    const j = { id: job.id, userId: job.userId, input: job.input as Record<string, unknown> };
    return runGenerationJob(await genDeps("image", j, ctl.signal, ctl.heartbeat), j, "image");
  });
  // 重做 / 补齐 on a finished image set: the redone images go back into the same message.
  queue.process(IMAGE_REDO_TASK, async (job, ctl) => {
    const j = { id: job.id, userId: job.userId, input: job.input as Record<string, unknown> };
    return runImageSetRedo(await genDeps("image", j, ctl.signal, ctl.heartbeat), j);
  });
  queue.process("video.generate", async (job, ctl) => {
    const j = { id: job.id, userId: job.userId, input: job.input as Record<string, unknown> };
    return runGenerationJob(await genDeps("video", j, ctl.signal, ctl.heartbeat), j, "video");
  });
  const { segments: segmentConcurrency } = marketingQueueLimits();
  queue.process("marketing.video", async (job, ctl) => runMarketingVideo({
    db, dataRoot: resolve(ROOT, "data"), segmentConcurrency, uploads: uploadStorage,
    generation: (child, signal) => genDeps("video", child, signal, ctl.heartbeat),
  }, { id: job.id, userId: job.userId, input: job.input as Record<string, unknown> }, ctl.signal));
  const comicMedia = new ComicMediaLibrary(resolve(ROOT, "data/comic-drama"), new PgComicLibrary(db.pool));
  queue.process(COMIC_RENDER_TASK, (job, ctl) => runComicRender(db.pool, comicMedia, job, ctl.signal, ctl.heartbeat));
  queue.process(COMIC_IMAGE_TASK, (job, ctl) => runComicImageGeneration({
    pool: db.pool, media: comicMedia, receiptPath: resolve(ROOT, "data/image-receipts"),
    provider: async (owner, model) => {
      const apiKey = await db.getUserApiKey(owner, managedKeysEnabled);
      if (!apiKey) throw new Error("MODEL_AUTH_REQUIRED");
      return providerFactory.image(model, apiKey);
    },
  }, job, ctl.signal));
  queue.process(COMIC_VIDEO_TASK, (job, ctl) => runComicVideoGeneration({
    pool: db.pool, media: comicMedia,
    heartbeat: ctl.heartbeat,
    checkCredits: createComicVideoCreditCheck(db, tokenhub, managedKeysEnabled),
    provider: async (owner, model) => {
      const apiKey = await db.getUserApiKey(owner, managedKeysEnabled);
      if (!apiKey) throw new Error("MODEL_AUTH_REQUIRED");
      return providerFactory.video(model, apiKey);
    },
  }, job, ctl.signal));
  // Digital presenters always use the owner's own model key: the gateway bills the owner.
  queue.process(DIGITAL_PRESENTER_TASK, async (job, ctl) => runDigitalPresenter({
    db, dataRoot: resolve(ROOT, "data"), storage,
    provider: async (userId, model) => {
      const apiKey = await db.getUserApiKey(userId, managedKeysEnabled);
      if (!apiKey) throw new GenerationError("MODEL_AUTH_REQUIRED", "模型账号不可用，请重新登录后继续生成。");
      return providerFactory.video(model, apiKey);
    },
    download: (url, signal) => urlToBytes(url, VIDEO_MAX_BYTES, { signal, timeoutMs: VIDEO_DOWNLOAD_TIMEOUT_MS }),
  }, { id: job.id, userId: job.userId, input: job.input as Record<string, unknown> }, ctl.signal));

  // Download-only retry: the vendor generation already succeeded but pulling
  // the media into our storage failed (e.g. slow CDN → download timed out).
  // The job carries `sourceUrl` + `mediaType`; we re-fetch that url with the
  // owning user's deps and finalize, without re-calling / re-billing the vendor.
  queue.process("generation.redownload", async (job, ctl) => {
    const input = job.input as Record<string, unknown>;
    const mediaType = input.mediaType === "image" ? "image" : "video";
    const j = { id: job.id, userId: job.userId, input };
    return redownloadGenerationJob(await genDeps(mediaType, j, ctl.signal), j, mediaType);
  });

  // Register memory.extract handler — runs a cheap LLM to pull durable user
  // facts/preferences from the latest turn and persist them. Best-effort.
  queue.process("memory.extract", async (job) => {
    const { conversationId, modelId } = job.input as { conversationId: string; modelId?: string };
    const userId = job.userId;

    // Some agents keep facts in their own controlled tables, not user memory.
    // This also guarantees their old queued tasks cannot fall back to an
    // environment LLM after a user's TokenHub key disappears.
    if (agentExtension(await db.getConversationAgentId(conversationId))?.disableUserMemory) {
      await queue.updateProgress(job.id, 100);
      return { upserts: 0, deletes: 0 };
    }

    const messages = await db.getMessages(conversationId);
    const turn = lastTurn(messages);
    if (!turn) {
      await queue.updateProgress(job.id, 100);
      return { upserts: 0, deletes: 0 };
    }

    const facts = new KnowledgeFacts(db.pool);
    const existing = await (process.env.KNOWLEDGE_MANAGEMENT_ENABLED === "1" ? new FactAwareMemory(memAdapter, facts) : memAdapter).list(userId);

    const apiKey = await db.getUserApiKey(userId, managedKeysEnabled);
    if (managedKeysEnabled && !apiKey) {
      throw new Error("managed New API credential unavailable");
    }
    const extractLlm =
      apiKey && modelId
        ? providerFactory.llm(modelId, apiKey)
        : fallbackExtractLlm;
    const extractModelId = apiKey && modelId ? modelId : fallbackExtractModelId;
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
    for await (const chunk of extractLlm.chat(buildExtractionMessages(turn, existing))) {
      if (chunk.type === "text") raw += chunk.content ?? "";
      if (chunk.type === "done" && chunk.usage) {
        inputTokens = chunk.usage.promptTokens;
        outputTokens = chunk.usage.completionTokens;
      }
    }

    const ext = parseExtraction(raw);
    if (process.env.KNOWLEDGE_MANAGEMENT_ENABLED === "1") await facts.suggest(userId, ext, job.id);
    else await applyExtraction(memAdapter, userId, ext);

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

  console.log("Worker started, listening for jobs");

  const shutdown = async () => {
    console.log("\nWorker shutting down...");
    stopComicTempCleanup();
    await queue.close();
    await db.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("Worker failed to start:", error);
  process.exit(1);
});
