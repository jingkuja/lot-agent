import { describe, it, expect, vi } from "vitest";
import { DB } from "../db/database.js";
import { GenCache, genCacheKey } from "./gen-cache.js";

describe("genCacheKey", () => {
  it("produces the same key regardless of object key insertion order", () => {
    const key1 = genCacheKey("image.generate", { prompt: "hello", size: "512x512", style: "vivid" });
    const key2 = genCacheKey("image.generate", { style: "vivid", prompt: "hello", size: "512x512" });
    expect(key1).toBe(key2);
  });

  it("produces the same key for identical nested objects with different key order", () => {
    const key1 = genCacheKey("video.generate", { prompt: "sunset", config: { fps: 30, durationSec: 5 } });
    const key2 = genCacheKey("video.generate", { config: { durationSec: 5, fps: 30 }, prompt: "sunset" });
    expect(key1).toBe(key2);
  });

  it("produces different keys for different inputs", () => {
    const key1 = genCacheKey("image.generate", { prompt: "cat" });
    const key2 = genCacheKey("image.generate", { prompt: "dog" });
    expect(key1).not.toBe(key2);
  });

  it("produces different keys for different types with same input", () => {
    const key1 = genCacheKey("image.generate", { prompt: "cat" });
    const key2 = genCacheKey("video.generate", { prompt: "cat" });
    expect(key1).not.toBe(key2);
  });

  it("key starts with gen:<type>: prefix", () => {
    const key = genCacheKey("image.generate", { prompt: "test" });
    expect(key).toMatch(/^gen:image\.generate:[a-f0-9]{64}$/);
  });

  it("handles array inputs stably", () => {
    const key1 = genCacheKey("batch", [1, 2, 3]);
    const key2 = genCacheKey("batch", [1, 2, 3]);
    expect(key1).toBe(key2);
  });
});

describe("GenCache", () => {
  it("shares completed results across instances until the renewed expiry", async () => {
    const db = new DB({ path: ":memory:" });
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await db.migrate();
      const cache = new GenCache(db.pool, 60);
      await cache.set("video", { assetIds: ["first"] });
      clock.mockReturnValue(2000);
      await cache.set("video", { assetIds: ["second"] });
      clock.mockReturnValue(61_000);
      expect(await new GenCache(db.pool).get("video")).toEqual({ assetIds: ["second"] });
      clock.mockReturnValue(62_000);
      expect(await cache.get("video")).toBeNull();
      await cache.set("other", {});
      expect((await db.pool.query("SELECT key FROM generation_cache")).rows).toEqual([{ key: "other" }]);
    } finally {
      clock.mockRestore();
      await db.close();
    }
  });
});
