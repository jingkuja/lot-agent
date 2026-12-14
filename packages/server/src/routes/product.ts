import { Hono, type Context } from "hono";
import { isInternationalMode } from "../util/locale-mode.js";

function publicUrl(value: string | undefined, fallback: string): string {
  try {
    const url = new URL(value?.trim() || fallback);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return fallback;
    return url.href;
  } catch {
    return fallback;
  }
}

/** Public deployment configuration only. */
export function createProductRoutes(flags: (c: Context) => Record<string, boolean> | Promise<Record<string, boolean>> = () => ({})) {
  const value = Number(process.env.globle);
  const globle = isInternationalMode() ? 1 : 0;
  const app = new Hono();
  app.get("/", async (c) => c.json({
    globle,
    showCompliance: !process.env.globle?.trim() || value === 0,
    webUrl: publicUrl(process.env.LOT_AGENT_PUBLIC_URL, "https://todoucloud.com/"),
    ...await flags(c),
  }));
  return app;
}
