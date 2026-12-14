import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ModelSettingsError, type ModelSettingsService } from "./service.js";

type Variables = { userId: string };

export function createModelSettingsRoutes(service: ModelSettingsService): Hono<{ Variables: Variables }> {
  const app = new Hono<{ Variables: Variables }>();

  app.use("*", bodyLimit({
    maxSize: 128 * 1024,
    onError: (c) => c.json({ error: "请求正文过大", code: "REQUEST_TOO_LARGE" }, 413),
  }));

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof ModelSettingsError) {
      return c.json({ error: error.message, code: error.code }, error.status);
    }
    console.error("[model-settings] request failed", { method: c.req.method, errorType: error.name });
    return c.json({ error: "模型设置服务异常，请稍后重试", code: "MODEL_SETTINGS_ERROR" }, 500);
  });

  app.get("/", async (c) => c.json(await service.getSettings()));

  app.post("/providers", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "无效的 JSON 请求体", code: "INVALID_JSON" }, 400);
    }
    const provider = await service.createProvider(body);
    return c.json({ provider }, 201);
  });

  app.put("/providers/:id", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "无效的 JSON 请求体", code: "INVALID_JSON" }, 400);
    }
    const provider = await service.upsertProvider(c.req.param("id"), body);
    return c.json({ provider });
  });

  app.delete("/providers/:id", async (c) => {
    const result = await service.deleteProvider(c.req.param("id"));
    return c.json(result);
  });

  app.put("/defaults", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "无效的 JSON 请求体", code: "INVALID_JSON" }, 400);
    }
    const defaults = await service.updateDefaults(body);
    return c.json({ defaults });
  });

  app.post("/providers/:id/test", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const payload = body && typeof body === "object" ? body : {};
    const result = await service.testProvider({ ...payload, providerId: c.req.param("id") });
    return c.json(result);
  });

  app.post("/test", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json({ error: "无效的 JSON 请求体", code: "INVALID_JSON" }, 400);
    }
    const result = await service.testProvider(body);
    return c.json(result);
  });

  return app;
}
