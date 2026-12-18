import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB } from "./database.js";

describe("deleteMessagesFromAndAfter", () => {
  let db: DB;
  beforeEach(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    for (const id of ["a", "b"]) {
      await db.createConversation(id, id);
      await db.addMessage(id, id, "user", "first");
    }
    await db.addMessage("last", "a", "user", "last", { mediaHold: { sourceMessageId: "last" } });
    await db.addMessage("reply", "a", "assistant", "answer");
    await db.mergeConversationMetadata("a", { contextSummary: {}, keep: true });
  });
  afterEach(() => db.close());

  it("rejects a different conversation, older turn, or non-user message as a boundary", async () => {
    for (const id of ["b", "a", "reply"]) expect(await db.deleteMessagesFromAndAfter("a", id)).toBe(false);
    expect(await db.getMessages("a")).toHaveLength(3);
  });

  it("removes only the last turn, its hold and the stale summary", async () => {
    expect(await db.deleteMessagesFromAndAfter("a", "last")).toBe(true);
    expect((await db.getMessages("a")).map(m => m.id)).toEqual(["a"]);
    expect((await db.getConversation("a"))?.metadata).toEqual({ keep: true });
  });
});
