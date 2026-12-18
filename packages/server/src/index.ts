import "./load-env.js";
import { dataDir } from "./paths.js";
import { ensureMasterKey } from "./auth/local-key.js";
import { createDesktopToolRoutes } from "./desktop/routes.js";
import { createModelSettingsRoutes } from "./model-settings/routes.js";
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
import { loadServiceConfig } from "./config.js";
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
import { createProductRoutes } from "./routes/product.js";
import { createImageShareRoutes, createPublicImageShareRoutes } from "./routes/image-shares.js";
import { initializePosterFonts } from "./generation/poster-render.js";
import { rateLimit } from "./middleware/rate-limit.js";
import { LocalRateLimitStore } from "./middleware/local-rate-limit-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.LOT_ROOT || resolve(__dirname, "../../..");
const DATA = dataDir(ROOT);
const ASSETS_DIR = resolve(DATA, "assets");
// Skill-generated documents live in their own store, separate from the
// image/video material in data/assets.
const DOCS_DIR = resolve(DATA, "documents");
// User-uploaded files, served at /static/uploads.
const UPLOADS_DIR = resolve(DATA, "uploads");
const DEFAULT_CORS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

async function main() {
  initializePosterFonts();
  const serviceConfig = loadServiceConfig(ROOT);

  const token = process.env.LOT_LOCAL_TOKEN;
  delete process.env.LOT_LOCAL_TOKEN;
  process.env.SECRET_MASTER_KEY ||= ensureMasterKey(DATA);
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
  // The desktop gallery can load its remote index on first use, without contacting it at startup.
  const stopPosterRefresh = token ? () => posterLibrary.stop() : startPosterLibraryRefresh(posterLibrary);

  const app = new Hono<{ Variables: { userId: string } }>();
  const origins = (process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGINS.join(",")).split(",");
  const hostname = token ? "127.0.0.1" : process.env.LOT_HOST || "127.0.0.1";
  app.use("*", async (c, next) => {
    if (token) {
      if (c.req.header("x-lot-local-token") !== token) return c.json({ error: "Forbidden" }, 403);
    } else if (hostname === "127.0.0.1") {
      const origin = c.req.header("Origin");
      const host = c.req.header("Host") ?? "";
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (origin && !origins.includes(origin) && origin !== "http://" + host)) {
        return c.json({ error: "Forbidden" }, 403);
      }
    }
    return next();
  });

  const rateLimitStore = new LocalRateLimitStore();
  const RATE_LIMITS = {
    upload: { prefix: "rl:upload", limit: 30, windowMs: 60 * 1000 },
    // Chat send + regenerate share one bucket: both trigger an LLM turn.
    messages: { prefix: "rl:messages", limit: 30, windowMs: 60 * 1000 },
    // In-conversation generation + the standalone task API share one bucket:
    // both enqueue the same billed image/video jobs.
    generation: { prefix: "rl:generation", limit: 10, windowMs: 60 * 1000 },
  } as const;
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
  const UNLOGGED_PATHS = ["/static/", "/api/public/"];
  app.use("*", (c, next) => UNLOGGED_PATHS.some((path) => c.req.path.startsWith(path)) ? next() : requestLogger(c, next));
  app.use("*", cors({
    origin: origins,
    credentials: true,
  }));

  // Public routes
  app.get("/health", (c) => c.json({ status: "ok" }));

  app.route("/api/public/product", createProductRoutes());
  app.route("/api/public/shares", createPublicImageShareRoutes(service));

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
  app.use("/api/assets", localUserMw);
  app.use("/api/assets/*", localUserMw);
  app.use("/api/uploads/*", localUserMw);
  app.use("/api/poster-library/*", localUserMw);

  // userId-keyed rate limits — registered after localUserMw (so `userId` is set)
  // and before the route handlers below. Exact method+path so GET/SSE-poll
  // traffic (model list, task polling, etc.) is never limited.
  app.on("POST", "/api/uploads", uploadRateLimit);
  app.on("POST", "/api/conversations/:id/messages", messagesRateLimit);
  app.on("POST", "/api/conversations/:id/regenerate", messagesRateLimit);
  app.on("POST", "/api/conversations/:id/generations", generationRateLimit);
  app.on("POST", "/api/tasks", generationRateLimit);

  // Protected API routes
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
  app.route("/api/assets/shares", createImageShareRoutes(service));
  app.route("/api/assets", createAssetRoutes(service));
  app.route("/api/uploads", createUploadRoutes(service));

  // Static file serving is centralized in static-files.ts: streamed bodies
  // (Range support, no full-buffer reads) and a shared content policy that
  // isolates active content (HTML, SVG) from same-origin inline rendering —
  // see contentPolicy() for the whitelist rationale.
  // Generated files and private documents/uploads check ownership or signed tokens.
  app.get("/static/assets/:filename", staticFileHandler(ASSETS_DIR, { authorize: createOutputAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));
  app.get("/static/documents/:filename", staticFileHandler(DOCS_DIR, { authorize: createDocumentAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));
  app.get("/static/uploads/:filename", staticFileHandler(UPLOADS_DIR, { authorize: createUploadAccessGuard(service.db, undefined, { localUserId: localUser.id }) }));

  const port = process.env.PORT === "0" ? 0 : Number(process.env.PORT) || 3000;
  const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
    console.log("LOT_AGENT_READY=" + info.port);
  });
  let stopping = false;

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    console.log("\nShutting down...");
    stopPosterRefresh();
    await stopVolcAssetSync?.();
    await service.shutdown();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  if (process.send) {
    process.once("disconnect", shutdown);
    if (!process.connected) await shutdown();
  }
}

main().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
