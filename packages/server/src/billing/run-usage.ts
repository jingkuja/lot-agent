import type { AttemptUsage } from "@lot-agent/core";
import type { UsageMeter } from "./meter.js";

interface RecordedAttempt extends AttemptUsage {
  modelId: string;
  providerId?: string;
  cost?: number;
}

/** A run owns all model attempts, including compression and responses with a known partial usage. */
export class RunUsage {
  private readonly attempts: RecordedAttempt[] = [];
  private readonly writes: Promise<void>[] = [];
  private onLateUsage?: () => void;
  totalTokens = 0;
  cachedTokens = 0;
  totalCost = 0;

  constructor(private meter: UsageMeter, private userId: string, private runId: string) {}

  record(event: AttemptUsage, modelId: string, providerId?: string) {
    if (this.attempts.some(row => row.attempt === event.attempt)) return;
    const row: RecordedAttempt = { ...event, modelId, providerId };
    this.attempts.push(row);
    const { promptTokens, completionTokens, cachedPromptTokens } = event.usage;
    this.totalTokens += promptTokens + completionTokens;
    this.cachedTokens += cachedPromptTokens ?? 0;
    this.writes.push(this.charge(row));
    this.onLateUsage?.();
  }

  private async charge(row: RecordedAttempt) {
    try {
      row.cost = await this.meter.record({
        userId: this.userId, taskId: null, modelId: row.modelId,
        idempotencyKey: `agent:${this.runId}:${row.attempt}`,
        usage: { inputCount: row.usage.promptTokens, outputCount: row.usage.completionTokens },
      });
      this.totalCost += row.cost;
    } catch (error) {
      console.warn("[UsageMeter] Failed to record usage:", error);
    }
  }

  async flush() {
    while (this.writes.length) await Promise.all(this.writes.splice(0));
  }

  /** A transport can finish after the cancellation grace period. Serialize corrections only after both original saves. */
  afterClose(savedAttempts: number, persist: (summary: ReturnType<RunUsage["summary"]>) => Promise<void>) {
    let pending = Promise.resolve();
    this.onLateUsage = () => {
      pending = pending.then(async () => {
        await this.flush();
        if (savedAttempts === this.attempts.length) return;
        const snapshot = this.summary();
        await persist(snapshot);
        savedAttempts = snapshot.attempts.length;
      }).catch(() => console.warn("[RunUsage] Failed to reconcile late usage"));
    };
    if (savedAttempts !== this.attempts.length) this.onLateUsage();
  }

  summary() {
    return {
      totalTokens: this.totalTokens, cachedPromptTokens: this.cachedTokens,
      totalCost: this.totalCost, attempts: this.attempts.map(row => ({ ...row })),
    };
  }
}
