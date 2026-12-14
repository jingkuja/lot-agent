import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { createLocalUserMiddleware } from "./middleware.js";

function buildApp(localUserId: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", createLocalUserMiddleware(localUserId));
  app.get("/test", (c) => c.json({ userId: c.get("userId") }));
  return app;
}

describe("createLocalUserMiddleware", () => {
  const app = buildApp("local-user-1");

  it("injects localUserId when no Authorization header is present", async () => {
    const res = await app.request("/test");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: "local-user-1" });
  });

  it("injects localUserId regardless of arbitrary headers", async () => {
    const res = await app.request("/test", {
      headers: { Authorization: "Bearer ignored-token" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: "local-user-1" });
  });
});
