import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Redis from "ioredis";
import type { DB } from "../db/database.js";
const mocks = vi.hoisted(() => ({ queues: new Map<string, any>(), workers: new Map<string, any>() }));
vi.mock("bullmq", () => ({
  Queue: class {
    add = vi.fn(); getJob = vi.fn(async () => undefined); getActive = vi.fn(async () => [] as any[]); close = vi.fn();
    constructor(name: string) { mocks.queues.set(name, this); }
  },
  Worker: class {
    close = vi.fn();
    constructor(name: string, public run: (job: any) => Promise<unknown>, public options: any) { mocks.workers.set(name, this); }
  },
}));
import { BullmqJobQueue } from "./bullmq-queue.js";
import { DEFAULT_TASK_QUEUE } from "./task-queues.js";

function fixture() {
  const db = {
    createTask: vi.fn(),
    cancelTask: vi.fn(async () => true),
    markTaskRunning: vi.fn(async () => true),
    getTask: vi.fn(async (id: string) => ({
      id, type: "image.generate", status: "pending", input: { original: true },
      user_id: "owner", created_at: "now", updated_at: "now",
    })),
    getTaskStatus: vi.fn(async () => "running"),
    setTaskResult: vi.fn(),
    setTaskError: vi.fn(),
    markTaskRetryPending: vi.fn(),
    findStalePendingTasks: vi.fn(async (): Promise<{ id: string; type?: string }[]> => [{ id: "old-task" }]),
    setPendingTaskDiagnostic: vi.fn(),
  };
  const connection = { status: "ready", disconnect: vi.fn() };
  const queue = new BullmqJobQueue(db as unknown as DB, connection as unknown as Redis);
  return { queue, db, connection, ordinary: mocks.queues.get(DEFAULT_TASK_QUEUE) };
}

function stored(state: string) { return { getState: vi.fn(async () => state), retry: vi.fn(), remove: vi.fn() }; }
function job(id = "ordinary", name = "image.generate") {
  return { id, data: { taskId: id }, name, attemptsMade: 0, timestamp: Date.now(), opts: { attempts: 1 }, updateProgress: vi.fn() };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => { mocks.queues.clear(); mocks.workers.clear(); });
afterEach(() => vi.useRealTimers());

describe("pending diagnostics", () => {
  it.each(["waiting", "delayed", "prioritized", "active"])("keeps a healthy %s entry live", async state => {
    const f = fixture(); f.ordinary.getJob.mockResolvedValue(stored(state));
    await f.queue.diagnosePending(180_000);
    expect(f.db.setPendingTaskDiagnostic).toHaveBeenCalledWith("old-task", "等待队列处理");
    expect(f.db.setTaskError).not.toHaveBeenCalled();
  });

  it("distinguishes unreadable Redis from confirmed missing delivery", async () => {
    const f = fixture(); f.ordinary.getJob.mockRejectedValue(new Error("Redis unavailable"));
    await f.queue.diagnosePending(180_000);
    expect(f.db.setPendingTaskDiagnostic).toHaveBeenLastCalledWith("old-task", "队列状态待核实");
    f.ordinary.getJob.mockResolvedValue(undefined);
    await f.queue.diagnosePending(180_000);
    expect(f.db.setPendingTaskDiagnostic).toHaveBeenLastCalledWith("old-task", "投递未完成，可恢复排队");
    expect(f.db.setTaskError).not.toHaveBeenCalled();
  });

  it("bounds a hung Redis read without assuming delivery is missing", async () => {
    vi.useFakeTimers();
    const f = fixture(); f.ordinary.getJob.mockReturnValue(new Promise(() => {}));
    const diagnostic = f.queue.diagnosePending(180_000);
    await vi.advanceTimersByTimeAsync(2000); await diagnostic;
    expect(f.db.setPendingTaskDiagnostic).toHaveBeenCalledWith("old-task", "队列状态待核实");
  });

  it("does not enqueue diagnostic reads while Redis is disconnected", async () => {
    const f = fixture(); f.connection.status = "reconnecting";
    await f.queue.diagnosePending(180_000);
    expect(f.ordinary.getJob).not.toHaveBeenCalled();
    expect(f.db.setPendingTaskDiagnostic).toHaveBeenCalledWith("old-task", "队列状态待核实");
  });

  it("acknowledges durable cancellation during a Redis outage and prevents recovery", async () => {
    const f = fixture(); f.connection.status = "reconnecting";
    expect(await f.queue.cancel("same-id")).toBe(true);
    expect(f.db.cancelTask).toHaveBeenCalledWith("same-id");
    expect(f.ordinary.getJob).not.toHaveBeenCalled();
    expect(await f.queue.canResumePersisted("same-id")).toBe(false);
  });
});

describe("task queue workers", () => {
  it("persists routing metadata before enqueueing", async () => {
    const f = fixture();
    const id = await f.queue.enqueue("image.generate", { original: true }, "owner");
    expect(f.db.createTask).toHaveBeenCalledWith(id, "image.generate", { original: true }, "owner", DEFAULT_TASK_QUEUE);
    expect(f.ordinary.add).toHaveBeenCalledWith("image.generate", { taskId: id }, expect.objectContaining({ jobId: id }));
  });

  it("keeps a permitted retry pending and only makes the final attempt failed", async () => {
    const f = fixture(); f.queue.process("image.generate", async () => { throw new Error("temporary"); });
    const task = { ...job("ordinary", "image.generate"), opts: { attempts: 2 } };
    const worker = mocks.workers.get(DEFAULT_TASK_QUEUE);
    await expect(worker.run(task)).rejects.toThrow("temporary");
    expect(f.db.markTaskRetryPending).toHaveBeenCalledWith("ordinary", 1);
    expect(f.db.setTaskError).not.toHaveBeenCalled();
    await expect(worker.run({ ...task, attemptsMade: 1 })).rejects.toThrow("temporary");
    expect(f.db.setTaskError).toHaveBeenCalledWith("ordinary", "temporary", undefined);
  });

  it("stores the cause code of a typed worker error next to its message", async () => {
    const f = fixture(); f.queue.process("image.generate", async () => { throw Object.assign(new Error("timed out"), { errorCode: "TIMED_OUT" }); });
    await expect(mocks.workers.get(DEFAULT_TASK_QUEUE).run(job("ordinary", "image.generate"))).rejects.toThrow("timed out");
    expect(f.db.setTaskError).toHaveBeenCalledWith("ordinary", "timed out", "TIMED_OUT");
  });

  it("aborts on cancellation written by another process", async () => {
    vi.useFakeTimers();
    const f = fixture(), entered = deferred();
    let signal!: AbortSignal;
    f.queue.process("image.generate", async (_job, ctl) => {
      signal = ctl.signal; entered.resolve();
      await new Promise<void>(done => ctl.signal.addEventListener("abort", () => done(), { once: true }));
    });
    const running = mocks.workers.get(DEFAULT_TASK_QUEUE).run(job()); await entered.promise;
    f.db.getTaskStatus.mockResolvedValue("cancelled");
    await vi.advanceTimersByTimeAsync(1000); await running;
    expect(signal.aborted).toBe(true);
  });

  it("closes worker and queue before disconnecting", async () => {
    const f = fixture(); f.queue.process("image.generate", vi.fn());
    const workers = [...mocks.workers.values()];
    await f.queue.close();
    for (const worker of workers) expect(worker.close).toHaveBeenCalledOnce();
    expect(f.ordinary.close).toHaveBeenCalledOnce();
    expect(f.connection.disconnect).toHaveBeenCalledOnce();
  });
});
