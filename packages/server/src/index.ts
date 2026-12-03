import { createHash } from "node:crypto";
import { BullmqJobQueue } from "./jobs/bullmq-queue.js";
import { createAnalysisAudioRoutes } from "./marketing-analysis/audio-url.js";
import { createDesktopToolRoutes } from "./desktop/routes.js";
import { isFeishuEnabled } from "./feishu/client.js";
import { PgFeishuRepository } from "./feishu/repository.js";
import { FeishuService } from "./feishu/service.js";
import { FeishuChannel } from "./feishu/channel.js";
import { createFeishuRoutes, createFeishuPublicRoutes } from "./feishu/routes.js";
import { SecretBox } from "./auth/secret-box.js";
import { createVideoDraftRoutes } from "./routes/video-drafts.js";
import { createMarketingVideoRoutes } from "./marketing-video/routes.js";
import { MarketingNarrator } from "./marketing-video/narration.js";
import { createDigitalPresenterRoutes } from "./digital-presenter/routes.js";
import { adminApiKey, createAdminRoutes } from "./admin/routes.js";
import { digitalEmployeeMetrics, marketingMetrics } from "./admin/metrics.js";
import { marketingReconciliation } from "./admin/reconciliation.js";
import { PresenterVoicer } from "./digital-presenter/takes.js";
import { createPresenterMediaRoutes } from "./digital-presenter/files.js";
import { createAnalysisRoutes } from "./marketing-analysis/routes.js";
import { KnowledgeKeys } from "./knowledge/access/keys.js";
import { RedisKnowledgeLimiter } from "./knowledge/access/limiter.js";
import { createKnowledgeAccessRoutes } from "./knowledge/access/routes.js";
import { KnowledgeMaterials } from "./knowledge/materials.js";
import { KnowledgeRetriever } from "./knowledge/retrieval.js";
import { indexProfile } from "./knowledge/ingestion/profile.js";
import { createUserEmbedder } from "./knowledge/ingestion/runtime.js";
import { knowledgeQueueConfig } from "./knowledge/ingestion/config.js";
import { KnowledgeRepository } from "./knowledge/repository.js";
import { LocalKnowledgeStorage } from "./knowledge/private-storage.js";
import { createKnowledgeManageRoutes, createKnowledgePreviewRoutes } from "./knowledge/routes.js";
import { loadTwinVoiceConfig, TwinVoices } from "./digital-twin/voices.js";
import { PgTwinVoiceStore } from "./digital-twin/voice-store.js";
import "./load-env.js";
import { enqueueVolcGroup, startVolcAssetSync } from "./volc-assets/sync.js";
import { seedanceUsesAssetLibrary } from "./volc-assets/references.js";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { staticFileHandler } from "./static-files.js";
import { createDocumentAccessGuard, createOutputAccessGuard, createUploadAccessGuard } from "./generation/private-materials.js";
import { AgentService } from "./services/agent-service.js";
import { loadServiceConfig } from "./services/service-config.js";
import { createAuthMiddleware } from "./auth/middleware.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createConversationRoutes, createGenerationRoutes } from "./routes/conversations.js";
import { createPosterLibraryRoutes } from "./routes/poster-library.js";
import { PosterLibrary, startPosterLibraryRefresh } from "./generation/poster-library.js";
import { LocalStorage, OpenAISpeechProvider } from "@lot-agent/core";
import { staticPrefix } from "./util/public-base.js";
import { createSkillRoutes } from "./routes/skills.js";
import { createTraceRoutes } from "./routes/traces.js";
import { createRatingRoutes } from "./routes/ratings.js";
import { createMemoryRoutes } from "./routes/memory.js";
import { createAgentRoutes } from "./routes/agents.js";
import { createTaskRoutes } from "./routes/tasks.js";
import { createModelRoutes } from "./routes/models.js";
import { predictModelCost } from "./billing/model-estimate.js";
import { createAssetRoutes } from "./routes/assets.js";
import { createUploadRoutes } from "./routes/uploads.js";
import { createUsageRoutes, summarizeBalance } from "./routes/usage.js";
import { createPlatformRoutes, createPublishRoutes } from "./routes/publish.js";
import { createKnowledgeBaseRoutes } from "./routes/knowledge-bases.js";
import { digitalEmployeeProductFlags } from "./digital-employee/feature-scope.js";
import { registerDigitalEmployeeJobs } from "./digital-employee/jobs.js";
import { gatewayModelHeaders, internationalModelsEnabled } from "./tokenhub/model-access.js";
import { createDigitalEmployeeRoutes } from "./digital-employee/routes.js";
import { VirtualPaymentService } from "./payments/service.js";
import { PgVirtualPaymentRepository } from "./payments/repository.js";
import { createRechargeRoutes } from "./routes/recharge.js";
import {
  COMIC_DRAMA_API_ROOT, COMIC_MEDIA_PATH, comicDirectorDefinition, comicImageTier, comicVideoModel, selectComicImageModel, selectComicVideoModel,
  type ComicFrozenGenerationInput,
} from "@lot-agent/core/comic-drama";
import { PgComicDramaRepository } from "./comic-drama/repository.js";
import { PgComicDictionary } from "./comic-drama/dictionary.js";
import { PgComicLibrary } from "./comic-drama/library-repository.js";
import { ComicMediaLibrary } from "./comic-drama/media-library.js";
import { createComicLibraryRoutes } from "./comic-drama/library-routes.js";
import { createComicDramaRoutes } from "./comic-drama/routes.js";
import { createComicGenerationRoutes, createComicSeriesPreviewer } from "./comic-drama/generation-routes.js";
import { PgComicGeneration } from "./comic-drama/generation-repository.js";
import { PgComicVideo } from "./comic-drama/video-repository.js";
import { PgComicEdits } from "./comic-drama/edit-repository.js";
import { ComicEditSpeech } from "./comic-drama/edit-speech.js";
import { PgComicRenders } from "./comic-drama/render-repository.js";
import { createComicRenderRoutes } from "./comic-drama/render-routes.js";
import { startComicTempCleanup } from "./comic-drama/temp-cleanup.js";
import { ComicDirector, createComicDirectorExtension } from "./comic-drama/director-agent.js";
import { createComicDirectorLlmResolver, createComicDirectorModelPolicy } from "./comic-drama/director-model.js";
import { ComicPreTtsVoices } from "./comic-drama/pre-tts-voices.js";
import { ComicLibraryError } from "./comic-drama/library-db.js";
import { PgComicDirector } from "./comic-drama/director-repository.js";
import { createComicDirectorRoutes } from "./comic-drama/director-routes.js";
import { ComicDramaAi } from "./comic-drama/drama-ai.js";
import { PgComicSettings } from "./comic-drama/settings-repository.js";
import { comicRollout } from "./comic-drama/rollout.js";
import { registerAgentExtension } from "./services/agent-extensions.js";
import { createComicEditRoutes } from "./comic-drama/edit-routes.js";
import { createComicVoiceRoutes } from "./comic-drama/voice-routes.js";
import { ComicVoices } from "./comic-drama/voices.js";
import { quoteComicImageCatalogPrice, quoteComicImageGatewayPrice, quoteComicVideoPrices } from "./comic-drama/pricing.js";
import { lookupPricing } from "./models/catalog.js";
import { startComicSettlementSync } from "./comic-drama/settlement.js";
import { TokenhubBillingLogs } from "./tokenhub/billing-logs.js";
import { createProductRoutes } from "./routes/product.js";
import { createImageShareRoutes, createPublicImageShareRoutes } from "./routes/image-shares.js";
import { initializePosterFonts } from "./generation/poster-render.js";
import { rateLimit, clientIp, splitReadsAndChanges } from "./middleware/rate-limit.js";
import { RedisRateLimitStore } from "./middleware/redis-rate-limit-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");
const ASSETS_DIR = resolve(ROOT, "data/assets");
// Skill-generated documents live in their own store, separate from the
// image/video material in data/assets.
const DOCS_DIR = resolve(ROOT, "data/documents");
// User-uploaded files, served at /static/uploads.
const UPLOADS_DIR = resolve(ROOT, "data/uploads");
const DEFAULT_CORS_ORIGINS = ["http://localhost:5173", "https://aigc.todoucloud.com"];

async function main() {
  initializePosterFonts();
  const serviceConfig = await loadServiceConfig(ROOT);

  if (!serviceConfig.llm.openai.apiKey && !serviceConfig.llm.anthropic.apiKey) {
    console.warn("WARNING: No LLM API key configured. Set OPENAI_API_KEY or ANTHROPIC_API_KEY");
  }

  const service = new AgentService(serviceConfig);
  await service.init();
  const useVolcAssetLibrary = seedanceUsesAssetLibrary();
  const stopVolcAssetSync = useVolcAssetLibrary
    ? startVolcAssetSync(service.db, process.env.OPENAI_BASE_URL || "https://tokenhub.todoucloud.com/v1", service.managedKeysEnabled)
    : undefined;
  const posterLibrary = new PosterLibrary();
  const stopPosterRefresh = startPosterLibraryRefresh(posterLibrary);
  const feishu = isFeishuEnabled() ? new FeishuService(new PgFeishuRepository(service.db.pool), new SecretBox(process.env.SECRET_MASTER_KEY)) : null;
  service.feishuService = feishu;
  const feishuChannel = feishu ? new FeishuChannel(feishu,service,undefined,{
    route: reply => service.digitalEmployee.assignments.routeReply(reply,internationalModelsEnabled()),
  }) : null;
  feishuChannel?.start(process.env.FEISHU_LONG_CONNECTION !== "0");

  // Sessions hard-expire after 7 days (session-store.ts) but expired rows are
  // never otherwise deleted (#16) — sweep once at startup, then hourly. Runs
  // detached from the process lifecycle (`.unref()`) and never lets a sweep
  // failure crash the server.
  const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
  const sweepExpiredSessions = async () => {
    try {
      const deleted = await service.db.deleteExpiredSessions();
      if (deleted > 0) console.log(`Cleaned up ${deleted} expired session(s)`);
    } catch (err) {
      console.warn("Session cleanup failed:", err);
    }
  };
  void sweepExpiredSessions();
  setInterval(sweepExpiredSessions, SESSION_CLEANUP_INTERVAL_MS).unref();

  registerDigitalEmployeeJobs(service.digitalEmployee, {
    sendToOwner: feishu ? (userId, message) => feishu.send(userId, { recipient: "self", ...message }) : undefined,
    english: internationalModelsEnabled(),
  });

  // Long waits trigger diagnostics, never terminal failures. A queue entry may
  // legitimately wait behind long renders; Redis outages are not missing jobs.
  let diagnosingTasks = false;
  const diagnosePendingTasks = async () => {
    if (diagnosingTasks) return;
    diagnosingTasks = true;
    try {
      if (service.jobQueue instanceof BullmqJobQueue) {
        const queue = service.jobQueue;
        await queue.diagnosePending(3 * 60 * 1000);
        await new PgComicGeneration(service.db.pool).reconcileInterrupted(id => queue.canResumePersisted(id));
      }
    } catch {
      console.warn("[task-queue] pending diagnostics unavailable");
    } finally { diagnosingTasks = false; }
  };
  void diagnosePendingTasks();
  setInterval(diagnosePendingTasks, 60 * 1000).unref();

  // Debug mode (DEBUG=1): seed a stable login-less user whose empty key set makes
  // every provider resolution fall through to the env LLM. externalUserId 0 is
  // reserved (real users get their id from tokenhub).
  if (serviceConfig.debug) {
    const debugUser = await service.db.upsertUserByExternalId({
      externalUserId: 0,
      username: "debug",
      apiKeys: [],
    });
    service.debugUserId = debugUser.id;
    console.warn("DEBUG=1: auth disabled, using env model/key. Do NOT use in production.");
  }

  const app = new Hono<{ Variables: { userId: string } }>();

  // ── Rate limiting (report.md #21) ──────────────────────────────────────
  // Fixed-window counters on the shared Redis connection (same one used for
  // the model-catalog cache / session memory — see agent-service.ts `init`).
  // A single centralized table of limits so every endpoint's quota is
  // reviewable at a glance; store failures fail OPEN (see rate-limit.ts).
  const rateLimitStore = new RedisRateLimitStore(service.redis);
  const RATE_LIMITS = {
    // Login endpoints are unauthenticated (no userId yet) — keyed by IP.
    // /login and /token-login share one bucket: both are password/token
    // exchange attempts against the same abuse surface.
    login: { prefix: "rl:login", limit: 10, windowMs: 5 * 60 * 1000 },
    // Everything below is keyed by userId (post-authMw).
    upload: { prefix: "rl:upload", limit: 30, windowMs: 60 * 1000 },
    // Chat send + regenerate share one bucket: both trigger an LLM turn.
    messages: { prefix: "rl:messages", limit: 30, windowMs: 60 * 1000 },
    // In-conversation generation + the standalone task API share one bucket:
    // both enqueue the same billed image/video jobs.
    generation: { prefix: "rl:generation", limit: 10, windowMs: 60 * 1000 },
    // Customer-profile CRUD is bounded separately from chat. Natural-language
    // capture still runs through the existing message limit above.
    digitalEmployee: { prefix: "rl:digital-employee", limit: 90, windowMs: 60 * 1000 },
    // Open pages poll while work runs, so reads get their own, larger bucket.
    digitalEmployeeReads: { prefix: "rl:digital-employee-read", limit: 300, windowMs: 60 * 1000 },
    // Comic-drama studio opens several panels and polls active takes; split reads from mutations.
    comicDrama: { prefix: "rl:comic-drama", limit: 180, windowMs: 60 * 1000 },
    comicDramaReads: { prefix: "rl:comic-drama-read", limit: 600, windowMs: 60 * 1000 },
    // Fixed-key operations API, keyed by IP: bounds key guessing and heavy metric queries.
    admin: { prefix: "rl:admin", limit: 30, windowMs: 60 * 1000 },
  } as const;
  const loginRateLimit = rateLimit({ store: rateLimitStore, keyFn: clientIp, ...RATE_LIMITS.login });
  const uploadRateLimit = rateLimit({
    store: rateLimitStore,
    keyFn: (c) => c.get("userId"),
    ...RATE_LIMITS.upload,
  });
  const messagesRateLimit = rateLimit({
    store: rateLimitStore,
    keyFn: (c) => c.get("userId"),
    ...RATE_LIMITS.messages,
  });
  const generationRateLimit = rateLimit({
    store: rateLimitStore,
    keyFn: (c) => c.get("userId"),
    ...RATE_LIMITS.generation,
  });
  // Same bucket as other generations, with a message the studio can show as it is.
  const marketingGenerationRateLimit = rateLimit({
    store: rateLimitStore,
    keyFn: (c) => c.get("userId"),
    ...RATE_LIMITS.generation,
    message: "生成请求过于频繁，请 1 分钟后再试。",
  });
  const digitalEmployeeRateLimit = splitReadsAndChanges(
    rateLimit({
      store: rateLimitStore,
      keyFn: (c) => c.get("userId"),
      ...RATE_LIMITS.digitalEmployeeReads,
      message: "操作太频繁，请稍后再试。",
    }),
    rateLimit({
      store: rateLimitStore,
      keyFn: (c) => c.get("userId"),
      ...RATE_LIMITS.digitalEmployee,
      message: "操作太频繁，请稍后再试。",
    })
  );
  const comicDramaRateLimit = splitReadsAndChanges(
    rateLimit({
      store: rateLimitStore,
      keyFn: (c) => c.get("userId"),
      ...RATE_LIMITS.comicDramaReads,
      message: "操作太频繁，请稍后再试。",
    }),
    rateLimit({
      store: rateLimitStore,
      keyFn: (c) => c.get("userId"),
      ...RATE_LIMITS.comicDrama,
      message: "操作太频繁，请稍后再试。",
    })
  );

  const requestLogger = logger();
  // These paths can carry capabilities in the query string.
  const UNLOGGED_PATHS = [
    "/static/", "/api/rag/preview/", "/api/public/feishu/", "/api/public/marketing-analysis-audio/", "/api/public/digital-presenter-media/",
    COMIC_MEDIA_PATH,
  ];
  app.use("*", (c, next) => UNLOGGED_PATHS.some((path) => c.req.path.startsWith(path)) ? next() : requestLogger(c, next));
  app.use("*", cors({
    origin: (process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGINS.join(",")).split(","),
    credentials: true,
  }));

  // Public routes
  app.get("/health", (c) => c.json({ status: "ok" }));

  // Auth routes — PUBLIC (no bearer token required). Rate limit mounted on
  // the exact POST paths (method+path match) BEFORE the route below, so it
  // runs first in the chain without touching GET /public-key, /mode, /me.
  app.on("POST", "/api/auth/login", loginRateLimit);
  app.on("POST", "/api/auth/phone-login", loginRateLimit);
  app.on("POST", "/api/auth/verification/email", loginRateLimit);
  app.on("POST", "/api/auth/verification/phone", loginRateLimit);
  app.on("POST", "/api/auth/phone-binding/verification", loginRateLimit);
  app.on("POST", "/api/auth/phone-binding", loginRateLimit);
  app.on("POST", "/api/auth/register", loginRateLimit);
  app.on("POST", "/api/auth/token-login", loginRateLimit);
  app.on("POST", "/api/auth/wechat-login", loginRateLimit);
  app.on("POST", "/api/auth/wechat-bind", loginRateLimit);
  app.on("POST", "/api/auth/wechat-phone-bind", loginRateLimit);
  app.on("POST", "/api/auth/wechat-phone-bind/confirm", loginRateLimit);
  app.on("PATCH", "/api/auth/profile", loginRateLimit);
  app.route("/api/auth", createAuthRoutes(service, useVolcAssetLibrary ? (owner) => enqueueVolcGroup(service.db.pool, owner) : undefined));
  const rollout = comicRollout();
  const comicDramaEnabled = rollout.enabled;
  const comicSettings = new PgComicSettings(service.db.pool);
  const directorRepo = new PgComicDirector(service.db.pool);
  const comicDirectorModels = createComicDirectorModelPolicy();
  const resolveComicDirectorLlm = createComicDirectorLlmResolver({
    getUserApiKey: (owner, managed) => service.db.getUserApiKey(owner, managed),
    managedKeysEnabled: service.managedKeysEnabled,
    listLlmModels: async (owner, key) => (await service.getUserModelCatalog(owner, key))?.llm.map(model => model.id) ?? [],
    llm: (model, key) => service.providerFactory.llm(model, key),
  }, comicDirectorModels);
  const directorExtension = createComicDirectorExtension(directorRepo, resolveComicDirectorLlm, comicDramaEnabled);
  registerAgentExtension(directorExtension);
  service.agentRegistry.register(comicDirectorDefinition);
  app.route("/api/public/product", createProductRoutes(async c => {
    c.header("Cache-Control", "private, no-store");
    const token = c.req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1].trim();
    const session = rollout.personalized && token ? await service.sessions.resolve(token).catch(() => null) : null;
    const ownerId = session?.userId ?? (serviceConfig.debug ? service.debugUserId : undefined);
    return { ...digitalEmployeeProductFlags(), comicDramaEnabled: rollout.showEntry(ownerId) };
  }));
  app.route("/api/public/shares", createPublicImageShareRoutes(service));
  app.use("/api/public/feishu/*", loginRateLimit);
  app.route("/api/public/feishu", createFeishuPublicRoutes(feishu));

  // Operations API: a fixed key from ADMIN_API_KEY, not a user session. Unmounted when unset.
  const adminKey = adminApiKey();
  if (adminKey) {
    app.use("/api/admin/*", rateLimit({ store: rateLimitStore, keyFn: clientIp, ...RATE_LIMITS.admin }));
    app.route("/api/admin", createAdminRoutes({
      marketingMetrics: (hours) => marketingMetrics(service.db.pool, hours),
      marketingReconciliation: (hours) => marketingReconciliation(service.db.pool, hours),
      digitalEmployeeMetrics: (hours) => digitalEmployeeMetrics(service.db.pool, hours),
    }, adminKey));
  }

  // Auth guard for all other /api/* routes
  const authMw = createAuthMiddleware(service.sessions, {
    debug: serviceConfig.debug,
    debugUserId: service.debugUserId,
  });
  app.use("/api/conversations/*", authMw);
  app.use("/api/skills/*", authMw);
  app.use("/api/traces/*", authMw);
  app.use("/api/ratings/*", authMw);
  app.use("/api/memory/*", authMw);
  app.use("/api/agents", authMw);
  app.use("/api/agents/*", authMw);
  app.use("/api/models", authMw);
  app.use("/api/models/*", authMw);
  app.use("/api/tasks/*", authMw);
  app.use("/api/video-drafts", authMw);
  app.use("/api/marketing-videos", authMw);
  app.use("/api/marketing-videos/*", authMw);
  app.use("/api/marketing-video-analyses", authMw);
  app.use("/api/marketing-video-analyses/*", authMw);
  app.use("/api/digital-presenters", authMw);
  app.use("/api/digital-presenters/*", authMw);
  app.use("/api/video-drafts/*", authMw);
  app.use("/api/assets", authMw);
  app.use("/api/assets/*", authMw);
  app.use("/api/uploads/*", authMw);
  app.use("/api/poster-library/*", authMw);
  app.use("/api/usage/*", authMw);
  app.use("/api/recharge/*", authMw);
  app.use("/api/balance", authMw);
  app.use("/api/platform/*", authMw);
  app.use("/api/publish/*", authMw);
  app.use("/api/knowledge-bases", authMw);
  app.use("/api/knowledge-bases/*", authMw);
  app.use("/api/digital-employee", authMw);
  app.use("/api/digital-employee/*", authMw);
  app.use("/api/feishu/*", authMw);
  app.on("POST", "/api/feishu/*", rateLimit({ store:rateLimitStore, keyFn:c => c.get("userId"), prefix:"rl:feishu", limit:90, windowMs:60_000 }));

  // userId-keyed rate limits — registered after authMw (so `userId` is set)
  // and before the route handlers below. Exact method+path so GET/SSE-poll
  // traffic (model list, task polling, etc.) is never limited.
  app.on("POST", "/api/uploads", uploadRateLimit);
  app.on("POST", "/api/conversations/:id/messages", messagesRateLimit);
  app.on("POST", "/api/conversations/:id/regenerate", messagesRateLimit);
  app.on("POST", "/api/conversations/:id/generations", generationRateLimit);
  app.on("POST", "/api/tasks", generationRateLimit);
  app.on("POST", "/api/video-drafts", messagesRateLimit);
  app.on("POST", "/api/marketing-videos/copy", messagesRateLimit);
  app.on("POST", "/api/marketing-videos/:id/review", messagesRateLimit);
  app.on("POST", "/api/marketing-videos/:id/storyboard", messagesRateLimit);
  app.on("POST", "/api/marketing-videos/:id/publication", messagesRateLimit);
  app.on("POST", "/api/marketing-videos/:id/generate", marketingGenerationRateLimit);
  app.on("POST", "/api/marketing-videos/:id/revise", marketingGenerationRateLimit);
  app.on("POST", "/api/marketing-video-analyses", generationRateLimit);
  app.on("POST", "/api/marketing-video-analyses/uploads", uploadRateLimit);
  app.on("POST", "/api/marketing-video-analyses/:id/resume", generationRateLimit);
  app.on("POST", "/api/digital-presenters/script", messagesRateLimit);
  app.on("POST", "/api/digital-presenters/:id/review", messagesRateLimit);
  app.on("POST", "/api/digital-presenters/:id/speech", generationRateLimit);
  app.on("POST", "/api/digital-presenters/:id/generate", generationRateLimit);
  app.on("POST", "/api/digital-presenters/:id/resume", generationRateLimit);
  app.use("/api/digital-employee/*", digitalEmployeeRateLimit);

  // Protected API routes
  app.route("/api/feishu", createFeishuRoutes(feishu, userId => feishuChannel?.abortUser(userId), appId => feishuChannel?.connectionStatus(appId) ?? "disabled"));
  app.route("/api/conversations", createDesktopToolRoutes(service));
  app.route("/api/conversations", createConversationRoutes(service));
  app.route("/api/conversations", createGenerationRoutes(service, {
    assets: new LocalStorage(ASSETS_DIR, staticPrefix("/static/assets")),
    posterLibrary,
  }));
  app.route("/api/poster-library", createPosterLibraryRoutes(posterLibrary));
  app.route("/api/skills", createSkillRoutes(service));
  app.route("/api/traces", createTraceRoutes(service));
  app.route("/api/ratings", createRatingRoutes(service));
  app.route("/api/memory", createMemoryRoutes(service));
  app.route("/api/agents", createAgentRoutes(service));
  app.route("/api/models", createModelRoutes(service));
  app.route("/api/tasks", createTaskRoutes(service));
  app.route("/api/video-drafts", createVideoDraftRoutes(service));
  // The digital twin lives in the private knowledge store; without it there is no cloned voice.
  const knowledgeManagement = process.env.KNOWLEDGE_MANAGEMENT_ENABLED === "1" ? (() => {
    const repository = new KnowledgeRepository(service.db.pool, process.env.KNOWLEDGE_INGESTION_ENABLED === "1" ? knowledgeQueueConfig().queueName : undefined);
    const storage = new LocalKnowledgeStorage(resolve(ROOT, "data/knowledge"));
    const voices = new TwinVoices({
      repository, storage, store: new PgTwinVoiceStore(service.db.pool),
      // Same gateway and per-user key as other model calls; no shared env key fallback.
      speech: { apiKey: (userId) => service.db.getUserApiKey(userId, service.managedKeysEnabled), baseUrl: () => process.env.OPENAI_BASE_URL || "https://tokenhub.todoucloud.com/v1" },
    });
    return { repository, storage, voices };
  })() : undefined;
  app.on("POST", "/api/marketing-videos/:id/narration", marketingGenerationRateLimit);
  app.on("POST", "/api/marketing-videos/:id/key-art", marketingGenerationRateLimit);
  app.route("/api/marketing-videos", createMarketingVideoRoutes(service, resolve(ROOT, "data"), undefined, undefined,
    new MarketingNarrator(service.db.pool, resolve(ROOT, "data"), knowledgeManagement?.voices)));
  app.route("/api/marketing-video-analyses", createAnalysisRoutes(service, resolve(ROOT, "data/marketing-analysis")));
  app.route("/api/digital-presenters", createDigitalPresenterRoutes(service, resolve(ROOT, "data"), new PresenterVoicer(service.db.pool, resolve(ROOT, "data"), knowledgeManagement?.voices)));
  app.route("/api/assets/shares", createImageShareRoutes(service));
  app.route("/api/assets", createAssetRoutes(service));
  app.route("/api/uploads", createUploadRoutes(service));
  app.route("/api/usage", createUsageRoutes(service));
  const virtualPayments = new VirtualPaymentService(new PgVirtualPaymentRepository(service.db.pool), service.tokenhub);
  const stopVirtualPayments = service.managedKeysEnabled ? virtualPayments.start() : async () => {};
  app.route("/api/recharge", createRechargeRoutes(service, virtualPayments));
  app.route("/api/platform", createPlatformRoutes(service));
  app.route("/api/publish", createPublishRoutes(service));
  app.route("/api/knowledge-bases", createKnowledgeBaseRoutes(service));
  // Management can be developed independently while chat remains explicitly remote.
  if (knowledgeManagement) {
    const { repository, storage, voices } = knowledgeManagement;
    app.use("/api/rag/manage/*", authMw);
    app.on("POST", "/api/rag/manage/uploads", uploadRateLimit);
    app.on("POST", "/api/rag/manage/items/:id/voice", uploadRateLimit);
    app.on("POST", "/api/rag/manage/items/:id/voice/speech", generationRateLimit);
    const profile = indexProfile(process.env.OPENAI_BASE_URL ?? "https://tokenhub.wetok.ai/v1");
    const retriever = process.env.KNOWLEDGE_INGESTION_ENABLED === "1" ? new KnowledgeRetriever(service.db.pool, profile, (owner, selectedProfile) => createUserEmbedder(service.db, selectedProfile, owner)) : undefined;
    app.route("/api/rag/manage", createKnowledgeManageRoutes(repository, storage, retriever, new KnowledgeMaterials(repository, storage, resolve(ROOT, "data")), voices));
    app.route("/api/rag/preview", createKnowledgePreviewRoutes(repository, storage));
    if (process.env.KNOWLEDGE_EXTERNAL_ENABLED === "1" && retriever) {
      const keys = new KnowledgeKeys(service.db.pool);
      const external = new KnowledgeRetriever(service.db.pool, profile,
        (owner, selectedProfile, scope) => createUserEmbedder(service.db, selectedProfile, owner, undefined, scope),
        (scope, request) => keys.authorize(scope, request));
      app.route("/api/rag/v1", createKnowledgeAccessRoutes(keys, external, storage, new RedisKnowledgeLimiter(service.redis)));
    }
  }
  app.route("/api/digital-employee", createDigitalEmployeeRoutes(service.digitalEmployee));
  const comicMedia = new ComicMediaLibrary(resolve(ROOT, "data/comic-drama"), new PgComicLibrary(service.db.pool));
  const comicEdits = new PgComicEdits(service.db.pool);
  const comicRenders = new PgComicRenders(service.db.pool, comicEdits);
  app.route(COMIC_MEDIA_PATH.slice(0, -1), comicMedia.publicRoutes(service.sessions, (id, key) => comicRenders.hasFile(id, key)));
  const comicRenderQueue = service.jobQueue instanceof BullmqJobQueue ? service.jobQueue : undefined;
  const COMIC_EPHEMERAL_PREVIEW_MAX_AGE_MS = 15 * 60_000;
  const purgeEphemeralPreviews = () => comicRenders.purgeExpiredEphemeral(
    COMIC_EPHEMERAL_PREVIEW_MAX_AGE_MS,
    key => comicMedia.removeRenderFile(key),
    renderId => comicRenderQueue?.stopCancelled(renderId) ?? Promise.resolve(),
  );
  const stopComicTempCleanup = startComicTempCleanup({
    mediaRoot: comicMedia.rootDir,
    purgeDeletedRenders: async () => {
      await purgeEphemeralPreviews();
      await comicRenders.purgeDeletedFiles(key => comicMedia.removeRenderFile(key));
      await new PgComicVideo(service.db.pool).purgeDeletedFiles(key => comicMedia.removeRenderFile(key));
    },
  });
  const ephemeralSweepTimer = setInterval(() => {
    void purgeEphemeralPreviews().catch(() => {});
  }, 5 * 60_000);
  ephemeralSweepTimer.unref();
  let stopComicSettlementSync: (() => Promise<void>) | undefined;
  if (comicDramaEnabled) {
    app.use(`${COMIC_DRAMA_API_ROOT}/*`, authMw, comicDramaRateLimit);
    app.use(`${COMIC_DRAMA_API_ROOT}/*`, async (c, next) => {
      if (!rollout.admits(c.get("userId"))) return c.notFound();
      await next();
    });
    app.on("POST", [
      `${COMIC_DRAMA_API_ROOT}/characters/:id/files`, `${COMIC_DRAMA_API_ROOT}/materials/:id/files`, `${COMIC_DRAMA_API_ROOT}/materials/upload`,
      `${COMIC_DRAMA_API_ROOT}/series/:id/clips/:clipId/keyframe/upload`,
      `${COMIC_DRAMA_API_ROOT}/settings/styles/:styleKey/reference/upload`,
    ], uploadRateLimit);
    const library = new PgComicLibrary(service.db.pool);
    const comicModelCatalog = async (owner: string, signal?: AbortSignal) => {
      const key = await service.db.getUserApiKey(owner, service.managedKeysEnabled);
      const catalog = key ? await service.getUserModelCatalog(owner, key, signal) : null;
      return { key, catalog };
    };
    const series = new PgComicDramaRepository(service.db.pool);
    const quoteComicImagePrice = async (owner: string, modelId?: string, options?: { size?: string; signal?: AbortSignal }) => {
      const [{ key, catalog }, prefs] = await Promise.all([
        comicModelCatalog(owner, options?.signal),
        comicSettings.getPreferences(owner),
      ]);
      const chosen = selectComicImageModel(catalog?.image ?? [], prefs.defaultImageModel);
      if (!chosen || (modelId && chosen !== modelId)) return null;
      if (key) {
        const live = await quoteComicImageGatewayPrice(service.tokenhub, billing, key, chosen, options);
        if (live) return live;
      }
      return quoteComicImageCatalogPrice(service.modelCatalog, chosen);
    };
    const canSelectComicVideo = async (owner: string, model: string) => {
      if (!comicVideoModel(model)) return false;
      const { catalog } = await comicModelCatalog(owner);
      return catalog?.video.some(item => item.id === model) === true;
    };
    const billing = new TokenhubBillingLogs(process.env.OPENAI_BASE_URL || "https://tokenhub.todoucloud.com/v1");
    app.get(`${COMIC_DRAMA_API_ROOT}/cost-rate`, async c => {
      const usdToCnyRate = await billing.usdToCnyRate(c.req.raw.signal).catch(() => null);
      c.header("Cache-Control", usdToCnyRate === null ? "no-store" : "private, max-age=60");
      return c.json({ usdToCnyRate }, usdToCnyRate === null ? 503 : 200);
    });
    stopComicSettlementSync = startComicSettlementSync(service.db, billing, service.managedKeysEnabled);
    const quoteComicVideoPrice = async (owner: string, modelId: string, inputs: ComicFrozenGenerationInput[], signal: AbortSignal) => {
      if (!comicVideoModel(modelId)) return null;
      const { key, catalog } = await comicModelCatalog(owner, signal).catch(() => ({ key: null, catalog: null }));
      signal.throwIfAborted();
      if (!key || !catalog?.video.some(item => item.id === modelId && item.provider === "openai-video")) return null;
      return quoteComicVideoPrices(service.tokenhub, billing, key, modelId, inputs, signal);
    };
    const edits = comicEdits;
    const speechModel = loadTwinVoiceConfig().targetModel;
    const libraryVoices = new ComicVoices(service.db.pool, comicMedia);
    const speech = new ComicEditSpeech(service.db.pool, edits, comicMedia, {
      presetModel: speechModel,
      libraryVoices,
      preTtsVoices: new ComicPreTtsVoices(service.db.pool, libraryVoices, resolveComicDirectorLlm),
      ownerSpeech: async owner => {
        const apiKey = await service.db.getUserApiKey(owner, service.managedKeysEnabled);
        return apiKey ? new OpenAISpeechProvider({ apiKey, headers: gatewayModelHeaders(),
          baseUrl: process.env.OPENAI_BASE_URL || "https://tokenhub.todoucloud.com/v1" }) : null;
      },
      clones: knowledgeManagement ? {
        ready: (owner, id) => knowledgeManagement.voices.ready(owner, id),
        speak: (owner, voice, input, signal) => knowledgeManagement.voices.speakAs(owner, voice, input, "wav", signal),
        list: async owner => {
          const { data } = await knowledgeManagement.repository.listItems(owner, 30, undefined, undefined,
            { sourceTypes: ["audio"], tags: ["digital-twin:voice"] });
          const ready = await Promise.allSettled(data.map(async item => {
            await knowledgeManagement.voices.ready(owner, item.id);
            return { id: item.id, title: item.title };
          }));
          return ready.flatMap(item => item.status === "fulfilled" ? [item.value] : []);
        },
      } : undefined,
    });
    app.on("POST", [
      `${COMIC_DRAMA_API_ROOT}/edits/:id/items/:itemId/lines/:lineId/speech`,
      `${COMIC_DRAMA_API_ROOT}/edits/:id/auto-dialogue`,
      `${COMIC_DRAMA_API_ROOT}/series/:id/clips/:clipId/pre-tts`,
      `${COMIC_DRAMA_API_ROOT}/series/:id/clips/:clipId/lines/:lineId/pre-tts/release`,
      `${COMIC_DRAMA_API_ROOT}/series/:id/pre-tts`,
      `${COMIC_DRAMA_API_ROOT}/voices/audition`,
      `${COMIC_DRAMA_API_ROOT}/voices`,
      `${COMIC_DRAMA_API_ROOT}/voices/character-design`,
      `${COMIC_DRAMA_API_ROOT}/characters/:id/voice/audition`,
    ], generationRateLimit);
    app.route(COMIC_DRAMA_API_ROOT, createComicEditRoutes(edits, speech, rollout.accepting));
    app.route(COMIC_DRAMA_API_ROOT, createComicVoiceRoutes(libraryVoices, rollout.accepting));
    app.on("POST", [
      `${COMIC_DRAMA_API_ROOT}/edits/:id/render`, `${COMIC_DRAMA_API_ROOT}/renders/:id/recover`,
    ], generationRateLimit);
    app.route(COMIC_DRAMA_API_ROOT, createComicRenderRoutes(comicRenders, comicMedia,
      service.jobQueue instanceof BullmqJobQueue ? service.jobQueue : undefined, rollout.accepting));
    app.on("POST", [
      `${COMIC_DRAMA_API_ROOT}/series/:id/director/proposals`,
      `${COMIC_DRAMA_API_ROOT}/series/:id/director/chat`,
      `${COMIC_DRAMA_API_ROOT}/dramas/:dramaId/outline/polish`,
      `${COMIC_DRAMA_API_ROOT}/dramas/:dramaId/script/generate`,
      `${COMIC_DRAMA_API_ROOT}/styles/polish`,
    ], generationRateLimit);
    app.on("POST", [
      `${COMIC_DRAMA_API_ROOT}/series/:id/director/import`,
      `${COMIC_DRAMA_API_ROOT}/dramas/:dramaId/import`,
      `${COMIC_DRAMA_API_ROOT}/style-references/upload`,
      `${COMIC_DRAMA_API_ROOT}/custom-styles/:id/reference/upload`,
    ], uploadRateLimit);
    const parser = fileURLToPath(new URL(`./workers/knowledge-parser.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url));
    const previewSeriesForDirector = service.jobQueue instanceof BullmqJobQueue
      ? createComicSeriesPreviewer({
        pool: service.db.pool, series, media: comicMedia,
        quotePrice: quoteComicImagePrice, quoteVideoPrice: quoteComicVideoPrice, settings: comicSettings,
      })
      : undefined;
    const directorToolsDeps = {
      episodes: series, library, settings: comicSettings,
      ...(previewSeriesForDirector ? {
        previewGeneration: async (owner: string, seriesId: string, body: Parameters<typeof previewSeriesForDirector>[2]) => {
          comicMedia.assertAvailable();
          const quote = await previewSeriesForDirector(owner, { kind: "series", id: seriesId }, body);
          await directorRepo.recordQuote(owner, seriesId, quote);
          return quote;
        },
      } : {}),
    };
    app.route(COMIC_DRAMA_API_ROOT, createComicDirectorRoutes(
      directorRepo,
      new ComicDirector(directorRepo, directorExtension, rollout.accepting, directorToolsDeps),
      parser,
      directorToolsDeps,
    ));
    app.route(COMIC_DRAMA_API_ROOT, createComicLibraryRoutes(library, new PgComicDictionary(service.db.pool), comicMedia, comicSettings,
      async (owner, { defaultImageModel, defaultVideoModel }) => {
        if (!defaultImageModel && !defaultVideoModel) return;
        const { catalog } = await comicModelCatalog(owner);
        if ((defaultImageModel && (!comicImageTier(defaultImageModel) || !catalog?.image.some(item => item.id === defaultImageModel)))
          || (defaultVideoModel && (!comicVideoModel(defaultVideoModel) || !catalog?.video.some(item => item.id === defaultVideoModel)))) {
          throw new ComicLibraryError("MODEL_UNAVAILABLE", 400);
        }
      }));
    const dramaAi = new ComicDramaAi({
      repo: series,
      resolveModel: resolveComicDirectorLlm,
      accepting: rollout.accepting,
    });
    app.route(COMIC_DRAMA_API_ROOT, createComicDramaRoutes(series, canSelectComicVideo, async owner => {
      const [prefs, { catalog }] = await Promise.all([comicSettings.getPreferences(owner), comicModelCatalog(owner)]);
      return selectComicVideoModel(catalog?.video ?? [], prefs.defaultVideoModel);
    }, parser, dramaAi));
    if (service.jobQueue instanceof BullmqJobQueue) {
      app.on("POST", [
        `${COMIC_DRAMA_API_ROOT}/series/:id/generate`,
        `${COMIC_DRAMA_API_ROOT}/characters/:id/generate`,
        `${COMIC_DRAMA_API_ROOT}/materials/:id/generate`,
        `${COMIC_DRAMA_API_ROOT}/video-takes/:id/frame`,
        `${COMIC_DRAMA_API_ROOT}/video-takes/:id/resume-credits`,
        `${COMIC_DRAMA_API_ROOT}/series/:id/episode-budget`,
      ], generationRateLimit);
      const repo = new PgComicGeneration(service.db.pool);
      const pruneQuotes = () => void repo.pruneExpiredQuotes().catch(() => console.warn("[comic-drama] quote cleanup unavailable"));
      pruneQuotes();
      setInterval(pruneQuotes, 60 * 60_000).unref();
      app.route(COMIC_DRAMA_API_ROOT, createComicGenerationRoutes({
        pool: service.db.pool, library, series, media: comicMedia, queue: service.jobQueue,
        accepting: rollout.accepting,
        quotePrice: quoteComicImagePrice,
        quoteVideoPrice: quoteComicVideoPrice,
        budgetPricing: async (owner, includeText, signal) => {
          const [{ key, catalog }, prefs] = await Promise.all([
            comicModelCatalog(owner, signal).catch(() => ({ key: null, catalog: null })), comicSettings.getPreferences(owner),
          ]);
          signal.throwIfAborted();
          const textModel = includeText ? comicDirectorModels(owner, catalog?.llm.map(model => model.id) ?? [])?.current() ?? null : null;
          let videoCatalog: ReturnType<typeof service.tokenhub.listModels> | undefined;
          let yuanRate: Promise<number> | undefined;
          return {
            imageModel: selectComicImageModel(catalog?.image ?? [], prefs.defaultImageModel), textModel, speechModel,
            predictionScope: key ? createHash("sha256").update(key).digest("hex") : undefined,
            videoModels: catalog?.video.filter(model => comicVideoModel(model.id)).map(model => model.id) ?? [],
            predict: async (usage, deadline) => {
              if (!key) throw new Error("MODEL_AUTH_REQUIRED");
              try {
                const [estimate, rate] = await Promise.all([
                  predictModelCost({
                    listModels: () => videoCatalog ??= service.tokenhub.listModels(key, deadline),
                    estimateModelCost: service.tokenhub.estimateModelCost.bind(service.tokenhub),
                  }, key, usage, deadline),
                  yuanRate ??= billing.usdToCnyRate(deadline),
                ]);
                // The estimator returns base quota points. Match the yuan basis used by the comic cost display.
                const points = estimate.estimatedPoints * rate;
                if (Number.isFinite(points) && points > 0) return { ...estimate, estimatedPoints: points };
                if (usage.image == null) return { ...estimate, estimatedPoints: points };
              } catch (error) {
                if (usage.image == null || deadline.aborted) throw error;
              }
              const entry = lookupPricing(service.modelCatalog, usage.model, "image", { fallbackToDefault: true });
              if (entry && typeof entry.unitPrice === "number" && Number.isFinite(entry.unitPrice) && entry.unitPrice > 0) {
                return {
                  model: usage.model,
                  pricingScheme: "catalog",
                  estimatedPoints: entry.unitPrice * 100 * (usage.image.count ?? 1),
                  estimatedQuota: null,
                };
              }
              throw new Error("IMAGE_PRICE_UNAVAILABLE");
            },
          };
        },
      }));
    }
  }

  // /api/balance alias → same balance logic, user-scoped
  app.get("/api/balance", async (c) => {
    const userId = c.get("userId");
    const user = await service.db.getUserById(userId);
    if (service.managedKeysEnabled && user?.external_user_id != null) {
      try {
        const [managed, dailySpend, monthlySpend] = await Promise.all([
          service.tokenhub.getManagedBalance(user.external_user_id),
          service.db.getDailySpend(userId),
          service.db.getMonthlySpend(userId),
        ]);
        return c.json({
          ...summarizeBalance(managed.remainAmount, managed.usedAmount, managed.rechargedAmount),
          status: managed.status,
          credentialVersion: managed.credentialVersion,
          policyRevision: managed.policyRevision,
          allowBalanceFallback: managed.allowBalanceFallback,
          dailySpend,
          monthlySpend,
        });
      } catch {
        return c.json({ error: "额度加载失败" }, 502);
      }
    }
    const [bal, dailySpend, monthlySpend, totalSpend] = await Promise.all([
      service.db.ensureUserBalance(userId),
      service.db.getDailySpend(userId),
      service.db.getMonthlySpend(userId),
      service.db.getTotalSpend(userId),
    ]);
    return c.json({
      ...summarizeBalance(bal.balance, totalSpend),
      daily_limit: bal.daily_limit,
      monthly_limit: bal.monthly_limit,
      dailySpend,
      monthlySpend,
    });
  });

  // Static file serving is centralized in static-files.ts: streamed bodies
  // (Range support, no full-buffer reads) and a shared content policy that
  // isolates active content (HTML, SVG) from same-origin inline rendering —
  // see contentPolicy() for the whitelist rationale.
  app.route("/api/public/marketing-analysis-audio", createAnalysisAudioRoutes(resolve(ROOT, "data/marketing-analysis")));
  // Vendors read presenter inputs only through signed, expiring links.
  app.route("/api/public/digital-presenter-media", createPresenterMediaRoutes(resolve(ROOT, "data")));
  // Marketing clips and made videos are private; other generated files stay public.
  app.get("/static/assets/:filename", staticFileHandler(ASSETS_DIR, { authorize: createOutputAccessGuard(service.db, service.sessions) }));
  app.get("/static/documents/:filename", staticFileHandler(DOCS_DIR, { authorize: createDocumentAccessGuard(service.db, service.sessions) }));
  app.get("/static/uploads/:filename", staticFileHandler(UPLOADS_DIR, { authorize: createUploadAccessGuard(service.db, service.sessions) }));

  const port = Number(process.env.PORT) || 3000;

  const shutdown = async () => {
    console.log("\nShutting down...");
    stopPosterRefresh();
    clearInterval(ephemeralSweepTimer);
    stopComicTempCleanup();
    await stopComicSettlementSync?.();
    await stopVirtualPayments();
    await feishuChannel?.stop();
    await stopVolcAssetSync?.();
    await service.shutdown();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
    console.log(`Server listening on 0.0.0.0:${info.port}`);
  });
}

main().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
