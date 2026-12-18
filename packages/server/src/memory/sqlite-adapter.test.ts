import { describe, expect, it } from "vitest";
import { DB } from "../db/database.js";
import { SqliteMemoryAdapter } from "./sqlite-adapter.js";

describe("SqliteMemoryAdapter", () => {
  it("persists structured metadata and scopes upserts, searches and deletions to the owner", async () => {
    const db = new DB({ path: ":memory:" });
    try {
      await db.migrate();
      const memory = new SqliteMemoryAdapter(db.pool);
      await memory.set("a", "drink", "coffee");
      await memory.set("b", "drink", "tea");
      const createdAt = (await memory.list("a"))[0].createdAt;
      await memory.set("a", "drink", "红茶", { tags: ["tea"] });
      expect(await memory.get("a", "drink")).toBe("红茶");
      expect(await memory.search("a", "红茶")).toEqual([
        { tier: "user", createdAt, key: "drink", value: "红茶", meta: { tags: ["tea"] } },
      ]);
      expect(await memory.search("a", "DRINK")).toHaveLength(1);
      expect(await memory.search("a", "%")).toEqual([]);
      expect(await memory.search("b", "红茶")).toEqual([]);
      await memory.delete("a", "drink");
      expect(await memory.get("a", "drink")).toBeUndefined();
      expect(await memory.get("b", "drink")).toBe("tea");
    } finally {
      await db.close();
    }
  });
});
