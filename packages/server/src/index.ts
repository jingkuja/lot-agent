import { BullmqJobQueue } from "./jobs/bullmq-queue.js";
import { createDesktopToolRoutes } from "./desktop/routes.js";
import { isFeishuEnabled } from "./feishu/client.js";
import { PgFeishuRepository } from "./feishu/repository.js";
import { FeishuService } from "./feishu/service.js";
import { FeishuChannel } from "./feishu/channel.js";
import { createFeishuRoutes, createFeishuPublicRoutes } from "./feishu/routes.js";
import { SecretBox } from "./auth/secret-box.js";
import { createVideoDraftRoutes } from "./routes/video-drafts.js";
import { createModelSettingsRoutes } from "./model-settings/routes.js";
import "./load-env.js";
import { enqueueVolcGroup, startVolcAssetSync } from "./volc-assets/sync.js";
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
import { createLocalUserMiddleware } from "./auth/middleware.js";
import { createConversationRoutes, createGenerationRoutes } from "./routes/conversations.js";
import { createPosterLibraryRoutes } from "./routes/poster-library.js";
import { PosterLibrary, startPosterLibraryRefresh } from "./generation/poster-library.js";
import { LocalStorage } from "@lot-agent/core";
import { staticPrefix } from "./util/public-base.js";
import { createSkillRoutes } from "./routes/skills.js";
import { createTraceRoutes } from "./routes/traces.js";
import { createRatingRoutes } from "./routes/ratings.js";
import { createMemoryRoutes } from "./routes/memory.js";
import { createAgentRoutes } from "./routes/agents.js";
import { createTaskRoutes } from "./routes/tasks.js";
import { createModelRoutes } from "./routes/models.js";
import { createAssetRoutes } from "./routes/assets.js";
import { createUploadRoutes } from "./routes/uploads.js";
import { createPlatformRoutes, createPublishRoutes } from "./routes/publish.js";
import { createProductRoutes } from "./routes/product.js";
import { createImageShareRoutes, createPublicImageShareRoutes } from "./routes/image-shares.js";
import { initializePosterFonts } from "./generation/poster-render.js";
import { rateLimit, clientIp } from "./middleware/rate-limit.js";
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
  const localUser = await service.db.upsertUserByExternalId({
    externalUserId: 0,
    username: "local",
    apiKeys: [],
  });
  service.localUserId = localUser.id;
  void service.modelSettings.resolveVolcAssetConfig().then((cfg) => {
    if (cfg.enabled) void enqueueVolcGroup(service.db.pool, localUser.id).catch(() => {});
  }).catch(() => {});
  const stopVolcAssetSync = startVolcAssetSync(service.db, () => service.modelSettings.resolveVolcAssetConfig());
  const posterLibrary = new PosterLibrary();
  const stopPosterRefresh = startPosterLibraryRefresh(posterLibrary);
  const feishu = isFeishuEnabled() ? new FeishuService(new PgFeishuRepository(service.db.pool), new SecretBox(process.env.SECRET_MASTER_KEY)) : null;
  service.feishuService = feishu;
  const feishuChannel = feishu ? new FeishuChannel(feishu, service) : null;
  feishuChannel?.start(process.env.FEISHU_LONG_CONNECTION !== "0");

  // Long waits trigger diagnostics, never terminal failures. A queue entry may
  // legitimately wait behind long renders; Redis outages are not missing jobs.
  let diagnosingTasks = false;
  const diagnosePendingTasks = async () => {
    if (diagnosingTasks) return;
    diagnosingTasks = true;
    try {
      if (service.jobQueue instanceof BullmqJobQueue) {
        await service.jobQueue.diagnosePending(3 * 60 * 1000);
      }
    } catch {
      console.warn("[task-queue] pending diagnostics unavailable");
    } finally { diagnosingTasks = false; }
  };
  void diagnosePendingTasks();
  setInterval(diagnosePendingTasks, 60 * 1000).unref();

  const app = new Hono<{ Variables: { userId: string } }>();

  // ── Rate limiting (report.md #21) ──────────────────────────────────────
  // Fixed-window counters on the shared Redis connection (same one used for
  // the model-catalog cache / session memory — see agent-service.ts `init`).
  // A single centralized table of limits so every endpoint's quota is
  // reviewable at a glance; store failures fail OPEN (see rate-limit.ts).
  const rateLimitStore = new RedisRateLimitStore(service.redis);
  const RATE_LIMITS = {
    feishuPublic: { prefix: "rl:feishu-public", limit: 30, windowMs: 60 * 1000 },
    upload: { prefix: "rl:upload", limit: 30, windowMs: 60 * 1000 },
    // Chat send + regenerate share one bucket: both trigger an LLM turn.
    messages: { prefix: "rl:messages", limit: 30, windowMs: 60 * 1000 },
    // In-conversation generation + the standalone task API share one bucket:
    // both enqueue the same billed image/video jobs.
    generation: { prefix: "rl:generation", limit: 10, windowMs: 60 * 1000 },
  } as const;
  const feishuPublicRateLimit = rateLimit({ store: rateLimitStore, keyFn: clientIp, ...RATE_LIMITS.feishuPublic });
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

  const requestLogger = logger();
  // These paths can carry capabilities in the query string.
  const UNLOGGED_PATHS = ["/static/", "/api/public/feishu/"];
  app.use("*", (c, next) => UNLOGGED_PATHS.some((path) => c.req.path.startsWith(path)) ? next() : requestLogger(c, next));
  app.use("*", cors({
    origin: (process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGINS.join(",")).split(","),
    credentials: true,
  }));

  // Public routes
  app.get("/health", (c) => c.json({ status: "ok" }));

  app.route("/api/public/product", createProductRoutes());
  app.route("/api/public/shares", createPublicImageShareRoutes(service));
  app.use("/api/public/feishu/*", feishuPublicRateLimit);
  app.route("/api/public/feishu", createFeishuPublicRoutes(feishu));

  // Standalone local-user context for all protected /api/* routes
  const localUserMw = createLocalUserMiddleware(localUser.id);
  app.use("/api/conversations/*", localUserMw);
  app.use("/api/skills/*", localUserMw);
  app.use("/api/traces/*", localUserMw);
  app.use("/api/ratings/*", localUserMw);
  app.use("/api/memory/*", localUserMw);
  app.use("/api/agents", localUserMw);
  app.use("/api/agents/*", localUserMw);
  app.use("/api/models", localUserMw);
  app.use("/api/models/*", localUserMw);
  app.use("/api/model-settings", localUserMw);
  app.use("/api/model-settings/*", localUserMw);
  app.use("/api/tasks/*", localUserMw);
  app.use("/api/video-drafts", localUserMw);
  app.use("/api/video-drafts/*", localUserMw);
  app.use("/api/assets", localUserMw);
  app.use("/api/assets/*", localUserMw);
  app.use("/api/uploads/*", localUserMw);
  app.use("/api/poster-library/*", localUserMw);
  app.use("/api/platform/*", localUserMw);
  app.use("/api/publish/*", localUserMw);
  app.use("/api/feishu/*", localUserMw);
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
  app.route("/api/model-settings", createModelSettingsRoutes(service.modelSettings));
  app.route("/api/tasks", createTaskRoutes(service));
  app.route("/api/video-drafts", createVideoDraftRoutes(service));
  app.route("/api/assets/shares", createImageShareRoutes(service));
  app.route("/api/assets", createAssetRoutes(service));
  app.route("/api/uploads", createUploadRoutes(service));
  app.route("/api/platform", createPlatformRoutes(service));
  app.route("/api/publish", createPublishRoutes(service));

  // Static file serving is centralized in static-files.ts: streamed bodies
  // (Range support, no full-buffer reads) and a shared content policy that
  // isolates active content (HTML, SVG) from same-origin inline rendering —
  // see contentPolicy() for the whitelist rationale.
  // Generated files and private documents/uploads check ownership or signed tokens.
  app.get("/static/assets/:filename", staticFileHandler(ASSETS_DIR, { authorize: createOutputAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));
  app.get("/static/documents/:filename", staticFileHandler(DOCS_DIR, { authorize: createDocumentAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));
  app.get("/static/uploads/:filename", staticFileHandler(UPLOADS_DIR, { authorize: createUploadAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));

  const port = Number(process.env.PORT) || 3000;

  const shutdown = async () => {
    console.log("\nShutting down...");
    stopPosterRefresh();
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
