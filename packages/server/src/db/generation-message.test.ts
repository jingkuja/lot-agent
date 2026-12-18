import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB } from "./database.js";

describe("generation message state in SQLite", () => {
  let db: DB;
  const owner = { conversationId: "c1", userId: "u1" };
  const metadata = {
    kind: "generation", mediaType: "image", providerId: "preset", requestId: "r1",
    imageInput: { prompt: "original" }, userMessageId: "m0", taskId: "t1",
  };
  beforeEach(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    await db.createConversation("c1", "first", undefined, undefined, "image", "u1");
    await db.addMessage("m0", "c1", "user", "hi");
    await db.addMessage("m1", "c1", "assistant", "", { status: "generating", metadata });
  });
  afterEach(() => db.close());

  it("scopes reads and updates to the owner and does not reopen a completed message", async () => {
    const patch = { status: "completed", metadata: { kind: "generation", taskId: "t1", assets: [] } };
    for (const other of [{ ...owner, userId: "u2" }, { ...owner, conversationId: "c2" }]) {
      expect(await db.getGenerationMessage("m1", other.conversationId, other.userId)).toBeNull();
      await db.updateMessageGeneration("m1", patch, other);
      await db.markMessageGenerationCancelled("m1", other);
      await db.markMessageGenerationFailed("m1", "forged", other);
    }
    expect((await db.getMessages("c1")).map(m => m.status)).toEqual(["completed", "generating"]);
    await db.updateMessageGeneration("m1", patch, owner);
    await db.updateMessageGeneration("m1", { status: "generating", metadata: {} }, owner);
    expect(await db.getGenerationMessage("m1", "c1", "u1")).toMatchObject({
      status: "completed",
      metadata: { ...patch.metadata, requestId: "r1", providerId: "preset", imageInput: metadata.imageInput, submissionTaskId: "t1" },
    });
  });

  it("only reopens a download failure once and retains the download source", async () => {
    expect(await db.resetGenerationForRedownload("m1", owner)).toBe(false);
    await db.updateMessageGeneration("m1", { status: "download_failed", metadata: { ...metadata, sourceUrl: "https://v/x" } }, owner);
    expect(await db.resetGenerationForRedownload("m1", { ...owner, userId: "u2" })).toBe(false);
    expect(await db.resetGenerationForRedownload("m1", owner)).toBe(true);
    expect(await db.resetGenerationForRedownload("m1", owner)).toBe(false);
    expect(await db.getImageSubmission("c1", "r1")).toMatchObject({ status: "generating", metadata: { sourceUrl: "https://v/x" } });
    await db.markMessageGenerationFailed("m1", "failed", owner);
    await db.markMessageGenerationCancelled("m1", owner);
    expect((await db.getGenerationMessage("m1", "c1", "u1"))?.metadata.error).toBe("failed");
  });

  it("retains original assets as versions, scopes references, and appends concurrent composites", async () => {
    for (const [id, userId] of [["old","u1"],["new","u1"],["other","u2"]]) {
      await db.createAsset({ id, userId, type: "image", storageKey: id+".png", mime: "image/png", sizeBytes: 1, url: "/static/assets/"+id+".png" });
    }
    await db.updateMessageGeneration("m1", {
      status: "completed", metadata: { ...metadata, status: "completed", assets: [{ url: "/static/assets/old.png" }] },
    }, owner);
    await db.updateGenerationMetadata("m1", owner, current => ({
      ...current, assets: [{ url: "/static/assets/new.png?key=v" }, { url: "/static/assets/other.png" }],
    }));
    const refs = await db.pool.query("SELECT asset_id FROM generation_asset_references");
    expect(refs.rows).toEqual([{ asset_id: "new" }]);
    expect((await db.listUserGeneratedImages("u1")).map(a => a.id)).toEqual(["new"]);
    await Promise.all(["a", "b"].map(url => db.appendGenerationComposite("m1", { url, layout: "grid", gap: true, mime: "image/png" }, owner)));
    expect((await db.getGenerationMessage("m1", "c1", "u1"))?.metadata.composites).toHaveLength(2);
  });
});
