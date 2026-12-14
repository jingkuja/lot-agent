import { calcCost, type UsageCounts } from "@lot-agent/core";
import type { ModelConfig } from "@lot-agent/core";
import type { DB } from "../db/database.js";

export class UsageMeter {
  constructor(
    private readonly db: DB,
    private readonly getModelConfig: (id: string) => ModelConfig | undefined
  ) {}

  /** Record a model call. Returns the cost in 元 (0 if model unknown). */
  async record(p: {
    userId: string;
    taskId?: string | null;
    modelId: string;
    usage: UsageCounts;
    idempotencyKey?: string;
  }): Promise<number> {
    const cfg = this.getModelConfig(p.modelId);
    if (!cfg) {
      console.warn(`[UsageMeter] unknown model "${p.modelId}", skipping billing`);
      return 0;
    }
    const cost = calcCost(cfg, p.usage);
    await this.db.writeUsageLog({
      userId: p.userId,
      taskId: p.taskId ?? null,
      modelId: cfg.id,
      modelType: cfg.type,
      inputCount: p.usage.inputCount,
      outputCount: p.usage.outputCount,
      totalCost: cost,
      ...(p.idempotencyKey ? { idempotencyKey: p.idempotencyKey } : {}),
    });
    return cost;
  }

  /** Standalone mode disables platform quota blocking. */
  async checkQuota(
    _userId: string,
    _estimatedCost: number
  ): Promise<{ ok: boolean; reason?: string; code?: "DAILY_LIMIT_EXCEEDED" | "MONTHLY_LIMIT_EXCEEDED" }> {
    return { ok: true };
  }
}
