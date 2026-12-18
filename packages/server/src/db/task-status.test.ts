import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB } from "./database.js";

describe("SQLite task transitions", () => {
  let db: DB;
  beforeEach(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    await db.createTask("t1", "video.generate", { original: true }, "owner");
  });
  afterEach(() => db.close());

  it("claims each pending job at most once and preserves the input", async () => {
    expect(await Promise.all([db.markTaskRunning("t1", 1), db.markTaskRunning("t1", 2)])).toEqual([true, false]);
    expect(await db.getTask("t1")).toMatchObject({ status: "running", attempts: 1, input: { original: true } });
    expect(await db.claimVideoSubmission("t1", "other")).toBe(false);
    expect(await db.claimVideoSubmission("t1", "owner")).toBe(true);
    expect(await db.claimVideoSubmission("t1", "owner")).toBe(false);
    expect(await db.getTaskVendorId("t1")).toBe("");
  });

  it.each(["pending", "running"])("a cancelled %s task stays cancelled despite late writes", async state => {
    if (state === "running") await db.markTaskRunning("t1", 1);
    expect(await db.cancelTask("t1")).toBe(true);
    expect(await db.markTaskRunning("t1", 2)).toBe(false);
    await db.setTaskResult("t1", { ok: true });
    await db.setTaskError("t1", "late failure");
    expect(await db.getTaskStatus("t1")).toBe("cancelled");
  });

  it("does not regress progress or overwrite a completed result", async () => {
    await db.markTaskRunning("t1", 1);
    await db.raiseTaskProgress("t1", 75, "loading");
    await db.raiseTaskProgress("t1", 25, "late");
    expect((await db.getTask("t1"))?.progress).toBe(75);
    await db.setTaskResult("t1", { ok: true });
    expect(await db.cancelTask("t1")).toBe(false);
    await db.setTaskError("t1", "late failure");
    expect(await db.getTask("t1")).toMatchObject({ status: "succeeded", output: { ok: true } });
  });

  it("ends a failed redo only while the task still owns the original card", async () => {
    await db.createConversation("c", "test", undefined, undefined, "image", "owner");
    await db.addMessage("card", "c", "assistant", "", { metadata: { redo: { status: "running", taskId: "latest" } } });
    for (const id of ["old", "latest"]) {
      await db.createTask(id, "image.set_redo", { conversationId: "c", redoMessageId: "card" }, "owner");
      await db.setTaskError(id, "missing provider");
      expect((await db.getMessages("c"))[0]).toMatchObject({
        status: "completed", metadata: { redo: { taskId: "latest", status: id === "old" ? "running" : "failed" } },
      });
    }
  });
});
