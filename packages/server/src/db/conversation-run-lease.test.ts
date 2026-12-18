import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB } from "./database.js";

describe("conversation run leases", () => {
  let db: DB;
  beforeEach(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    await db.createConversation("c1", "test");
  });
  afterEach(() => db.close());

  it("allows one owner, fences a stale writer, and preserves a new lease on late release", async () => {
    expect(await Promise.all(["a", "b"].map(id => db.claimConversationRun("c1", id, 60_000)))).toEqual([true, false]);
    await db.pool.query("UPDATE conversations SET run_started_at='2020-01-01T00:00:00.000Z'");
    expect(await db.claimConversationRun("c1", "b", 60_000)).toBe(true);
    await db.releaseConversationRun("c1", "a");
    expect(await db.renewConversationRun("c1", "b")).toBe(true);
    await expect(db.addMessage("lost", "c1", "user", "bad", { runId: "a" })).rejects.toThrow("lease");
    await db.releaseConversationRun("c1", "b");
    expect(await db.claimConversationRun("c1", "c", 60_000)).toBe(true);
    expect(await db.claimConversationRun("missing", "c", 60_000)).toBe(false);
  });

  it("rolls back sequence allocation and media holds when message insertion fails", async () => {
    await db.addMessage("m", "c1", "user", "one");
    await expect(db.addMessage("m", "c1", "user", "two", { mediaHold: { sourceMessageId: "m" } })).rejects.toThrow("UNIQUE");
    await Promise.all(Array.from({ length: 10 }, (_, i) => db.addMessage(String(i), "c1", "assistant", String(i))));
    expect((await db.getConversation("c1"))?.metadata).toEqual({});
    expect((await db.getMessages("c1")).map(m => m.seq)).toEqual([1,2,3,4,5,6,7,8,9,10,11]);
  });
});
