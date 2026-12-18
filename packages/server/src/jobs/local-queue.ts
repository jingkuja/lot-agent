import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { EnqueueOpts, JobControl, JobQueue, JobRecord } from "@lot-agent/core";
import type { DB } from "../db/database.js";

/** Shutdown leaves the durable task live. Only explicit user cancellation is terminal. */
export const QUEUE_STOPPED = Symbol("Local queue stopped");

interface Handler {
  run: (job: JobRecord, control: JobControl) => Promise<unknown>;
  resumable: boolean;
  active?: { id: string; controller: AbortController };
  timer?: NodeJS.Timeout;
  draining?: Promise<void>;
  requested?: boolean;
}

/**
 * The local server owns the database exclusively. The tasks table is the queue:
 * a lost wakeup cannot lose a committed job. One consumer per registered type
 * keeps video polling independent from chat memory extraction and image work.
 */
export class LocalJobQueue implements JobQueue {
  private readonly handlers = new Map<string, Handler>();
  private started = false;
  private closed = false;

  constructor(private readonly db: DB) {}

  process<I, O>(
    type: string,
    handler: (job: JobRecord<I>, ctl: JobControl) => Promise<O>,
    options: { resumable?: boolean } = {},
  ): void {
    if (this.started || this.handlers.has(type)) throw new Error("Register each task handler once before starting the queue");
    this.handlers.set(type, { run: handler as Handler["run"], resumable: options.resumable === true });
  }

  async start(): Promise<void> {
    if (this.closed || this.started) throw new Error("Queue has already started or closed");
    this.started = true;
    const { rows } = await this.db.pool.query<{ id: string; type: string; status: string }>(
      "SELECT id, type, status FROM tasks WHERE status IN ('running', 'pending')",
    );
    for (const task of rows) {
      const handler = this.handlers.get(task.type);
      if (handler && task.status === "pending") continue;
      // Only handlers which check durable submission receipts or perform downloads may resume.
      if (handler?.resumable) {
        await this.db.pool.query(
          "UPDATE tasks SET status = 'pending', updated_at = ? WHERE id = ? AND status = 'running'",
          [new Date().toISOString(), task.id],
        );
      } else {
        await this.db.setTaskError(task.id, "Task interrupted before completion", "INTERRUPTED");
      }
    }
    for (const type of this.handlers.keys()) this.wake(type);
  }

  async enqueue<I>(type: string, input: I, userId: string, opts?: EnqueueOpts): Promise<string> {
    if (this.closed || !this.handlers.has(type)) throw new Error("Task handler unavailable");
    if (opts?.delayMs || opts?.priority || opts?.idempotencyKey || (opts?.maxAttempts ?? 1) !== 1) {
      throw new Error("Local tasks use FIFO scheduling with no automatic retry");
    }
    const id = randomUUID();
    await this.db.createTask(id, type, input, userId);
    this.wake(type);
    return id;
  }

  /** Also called after a tool commits a task together with its chat receipt. */
  wake(type: string): void {
    if (this.closed || !this.started) return;
    const handler = this.handlers.get(type);
    if (!handler) throw new Error("Task handler unavailable");
    handler.requested = true;
    if (!handler.draining && !handler.timer) this.schedule(type, handler, 0);
  }

  // A wakeup inside a submission transaction must never inherit its permission to read uncommitted rows.
  private readonly schedule = AsyncLocalStorage.bind((type: string, handler: Handler, delay: number) => {
    handler.timer = setTimeout(() => {
      handler.timer = undefined;
      handler.draining = this.drain(type, handler)
        .catch(() => {
          // Recheck the queue after a storage error. Never re-run an already claimed handler here.
          console.warn("[task-queue] storage unavailable");
          if (!this.closed) this.schedule(type, handler, 5000);
        })
        .finally(() => {
          handler.draining = undefined;
          if (handler.requested) this.wake(type);
        });
    }, delay);
    handler.timer.unref();
  });

  private async drain(type: string, handler: Handler): Promise<void> {
    while (!this.closed) {
      handler.requested = false;
      const { rows } = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM tasks WHERE type = ? AND status = 'pending' ORDER BY created_at, rowid LIMIT 1", [type],
      );
      if (!rows[0] || this.closed) return;
      const id = rows[0].id;
      const job = await this.get(id);
      if (!job || job.status !== "pending") continue;
      if (this.closed) return;
      const controller = new AbortController();
      handler.active = { id, controller };
      try {
        const attempts = job.attempts + 1;
        if (!await this.db.markTaskRunning(id, attempts) || controller.signal.aborted) continue;
        const control: JobControl = { signal: controller.signal, heartbeat: () => {} };
        let output: unknown;
        try {
          output = await handler.run({ ...job, status: "running", attempts }, control);
        } catch (error) {
          if (controller.signal.aborted) continue;
          const code = (error as { errorCode?: unknown } | null)?.errorCode;
          await this.db.setTaskError(id, error instanceof Error ? error.message : "Task failed", typeof code === "string" ? code : undefined);
          continue;
        }
        // Guarded by status in storage, so a late completion cannot win against cancellation.
        await this.db.setTaskResult(id, output);
      } finally {
        handler.active = undefined;
      }
    }
  }

  async get(id: string): Promise<JobRecord | null> {
    const row = await this.db.getTask(id);
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      status: row.status as JobRecord["status"],
      progress: row.progress,
      stage: row.stage ?? undefined,
      attempts: row.attempts ?? 0,
      input: row.input,
      output: row.output ?? undefined,
      error: row.error ?? undefined,
      userId: row.user_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async cancel(id: string, updateCard?: () => Promise<void>): Promise<boolean> {
    const changed = await this.db.pool.transaction(async () => {
      if (!await this.db.cancelTask(id)) return false;
      await updateCard?.();
      return true;
    });
    if (changed) {
      for (const { active } of this.handlers.values()) {
        if (active?.id === id) active.controller.abort();
      }
    }
    return changed;
  }

  updateProgress(id: string, progress: number, stage?: string): Promise<void> {
    return this.db.updateTaskProgress(id, progress, stage);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const handler of this.handlers.values()) {
      clearTimeout(handler.timer);
      handler.active?.controller.abort(QUEUE_STOPPED);
    }
    await Promise.all(Array.from(this.handlers.values(), handler => handler.draining));
  }
}
