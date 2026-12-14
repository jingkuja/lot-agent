import { Hono } from "hono";
import type { AgentService } from "../services/agent-service.js";

type Variables = { userId: string };

/** GET / — the locally configured models (llm/image/video). */
export function createModelRoutes(service: AgentService): Hono<{ Variables: Variables }> {
  const app = new Hono<{ Variables: Variables }>();

  app.get("/", async (c) => {
    const userId = c.get("userId");
    const catalog = await service.getUserModelCatalog(userId);
    if (!catalog) return c.json({ llm: [], image: [], video: [] });
    return c.json(catalog);
  });

  return app;
}
