import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DB } from "../db/database.js";
import { LocalJobQueue, QUEUE_STOPPED } from "./local-queue.js";

let db: DB;
let queue: LocalJobQueue;
let dir: string | undefined;

async function setup(path = ":memory:") {
  db = new DB({ path });
  await db.migrate();
  queue = new LocalJobQueue(db);
}

afterEach(async () => {
  await queue?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("LocalJobQueue", () => {
  it("runs one job per type, keeps unrelated work moving, and never starts a cancelled job", async () => {
    await setup();
    const videos: string[] = [];
    let signal: AbortSignal | undefined;
    queue.process("video.generate", async (job, ctl) => {
      signal = ctl.signal;
      videos.push(job.id);
      await queue.updateProgress(job.id, 30, "polling");
      await new Promise(resolve => ctl.signal.addEventListener("abort", resolve, { once: true }));
      // Even a successful result cannot revive an explicitly cancelled task.
      return "late result";
    });
    queue.process("memory.extract", async job => ({ id: job.id }));
    await queue.start();
    const first = await queue.enqueue("video.generate", { prompt: "video" }, "owner");
    const second = await queue.enqueue("video.generate", {}, "owner");
    const memory = await queue.enqueue("memory.extract", {}, "owner");
    await vi.waitFor(async () => expect(await queue.get(memory)).toMatchObject({ status: "succeeded", output: { id: memory } }));
    expect(await queue.get(first)).toMatchObject({ status: "running", progress: 30, stage: "polling", input: { prompt: "video" } });
    expect(await queue.get(second)).toMatchObject({ status: "pending", attempts: 0 });
    expect(await queue.cancel(second)).toBe(true);
    await expect(queue.cancel(first, async () => { throw new Error("card unavailable"); })).rejects.toThrow("card unavailable");
    expect(await db.getTaskStatus(first)).toBe("running");
    expect(signal?.aborted).toBe(false);
    expect(await queue.cancel(first)).toBe(true);
    expect(signal?.aborted).toBe(true);
    await queue.close();
    expect(videos).toEqual([first]);
    expect(await queue.get(first)).toMatchObject({ status: "cancelled", output: undefined });
    expect(await queue.cancel(first)).toBe(false);
  });

  it("executes directly committed receipts once and stores a typed failure without retrying", async () => {
    await setup();
    const handler = vi.fn(async () => { throw Object.assign(new Error("uncertain"), { errorCode: "IMAGE_RESULT_UNKNOWN" }); });
    queue.process("image.generate", handler, { resumable: true });
    await queue.start();
    await db.createTask("committed", "image.generate", { original: true }, "owner");
    queue.wake("image.generate");
    queue.wake("image.generate");
    await vi.waitFor(async () => expect(await queue.get("committed")).toMatchObject({
      status: "failed", attempts: 1, error: "uncertain", userId: "owner",
    }));
    expect((await db.pool.query("SELECT error_code FROM tasks WHERE id = 'committed'")).rows[0].error_code).toBe("IMAGE_RESULT_UNKNOWN");
    expect(handler).toHaveBeenCalledOnce();
    await expect(queue.enqueue("unregistered", {}, "owner")).rejects.toThrow();
    await expect(queue.enqueue("image.generate", {}, "owner", { maxAttempts: 2 })).rejects.toThrow();
  });

  it("recovers pending jobs and resumable running jobs from disk, leaving interrupted unsafe writes stopped", async () => {
    dir = await mkdtemp(join(tmpdir(), "lot-queue-"));
    const path = join(dir, "tasks.db");
    await setup(path);
    let reason: unknown;
    queue.process("video.generate", async (job, { signal }) => {
      await db.setTaskVendorId(job.id, "vendor-id");
      await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      reason = signal.reason;
      signal.throwIfAborted();
    }, { resumable: true });
    await queue.start();
    const first = await queue.enqueue("video.generate", {}, "owner");
    const next = await queue.enqueue("video.generate", {}, "owner");
    await vi.waitFor(async () => expect(await db.getTaskVendorId(first)).toBe("vendor-id"));
    await db.createTask("unsafe", "memory.extract", {}, "owner");
    await db.markTaskRunning("unsafe", 1);
    await queue.close();
    expect(reason).toBe(QUEUE_STOPPED);
    expect(await db.getTaskStatus(first)).toBe("running");
    await db.close();

    await setup(path);
    const processed: unknown[] = [];
    queue.process("video.generate", async job => {
      processed.push([job.id, job.attempts, await db.getTaskVendorId(job.id)]);
      return job.id;
    }, { resumable: true });
    const unsafe = vi.fn();
    queue.process("memory.extract", unsafe);
    await queue.start();
    await vi.waitFor(async () => expect(await db.getTaskStatus(next)).toBe("succeeded"));
    expect(processed).toEqual([[first, 2, "vendor-id"], [next, 1, null]]);
    expect(await db.getTaskStatus("unsafe")).toBe("failed");
    expect(unsafe).not.toHaveBeenCalled();
  });
});
