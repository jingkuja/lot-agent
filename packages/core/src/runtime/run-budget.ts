import type { LLMProvider, ChatChunk } from "../types/index.js";
import { LLMResponseError } from "../llm/errors.js";
import { estimateTokens } from "../context/tokenizer.js";
import type { RuntimeObservation } from "./run-state.js";

export type AttemptUsage = {
  attempt: number;
  purpose: "reasoning" | "compression";
  usage: NonNullable<ChatChunk["usage"]>;
};

export class RunBudgetError extends Error {}

/** One budget shared by reasoning, compression and all provider retries. */
export class RunBudget {
  attempts = 0;
  private compressionAttempts = 0;
  inputTokens = 0;
  outputTokens = 0;
  cachedTokens = 0;
  cost = 0;
  constructor(private limits: {
    maxLlmAttempts: number; maxCompressionAttempts?: number; maxTotalTokens: number; maxCost?: number;
    tokenPrices?: { input: number; output: number };
  }, private observe?: (event: RuntimeObservation) => void, private onUsage?: (event: AttemptUsage) => void) {}

  /** Every summary and its transport retries must leave room for the actual answer. */
  get remainingCompressionAttempts(): number {
    return Math.max(0, Math.min(this.limits.maxLlmAttempts - this.attempts - 1,
      (this.limits.maxCompressionAttempts ?? 4) - this.compressionAttempts));
  }

  check(): void {
    if (this.attempts >= this.limits.maxLlmAttempts ||
      this.inputTokens + this.outputTokens >= this.limits.maxTotalTokens ||
      (this.limits.maxCost !== undefined && this.cost >= this.limits.maxCost)) {
      throw new RunBudgetError("Model request/token/cost budget exhausted");
    }
  }

  wrap(provider: LLMProvider, prices = this.limits.tokenPrices): LLMProvider {
    const budget = this;
    return {
      effectiveMaxTokens: provider.effectiveMaxTokens?.bind(provider),
      async *chat(messages, tools, opts) {
        let attempt = 0;
        let reported = false;
        // Summary requests are text-only. Reserve their full possible output before spending.
        const compression = opts?.purpose === "compression";
        const input = compression ? messages.reduce((sum, m) => sum + 4 + (typeof m.content === "string" ? estimateTokens(m.content) : 0), 0) : 0;
        const output = compression ? provider.effectiveMaxTokens?.(opts.params) ?? opts.params?.maxTokens ?? 0 : 0;
        const onAttempt = () => {
          budget.check();
          if (compression) {
            const cost = prices ? (prices.input * input + prices.output * output) / 1000 : 0;
            if (!budget.remainingCompressionAttempts || budget.inputTokens + budget.outputTokens + input + output >= budget.limits.maxTotalTokens ||
              (budget.limits.maxCost !== undefined && budget.cost + cost >= budget.limits.maxCost)) {
              throw new RunBudgetError("Compression budget exhausted");
            }
            budget.compressionAttempts++;
          }
          attempt = ++budget.attempts;
          reported = false;
          budget.observe?.({ type: "llm_start", attempt, purpose: opts?.purpose ?? "reasoning" });
          opts?.onAttempt?.();
        };
        const onAttemptEnd = (error?: unknown) => {
          if (error instanceof LLMResponseError && error.usage) record(error.usage);
          budget.observe?.({ type: "llm_end", attempt, failed: error !== undefined });
          opts?.onAttemptEnd?.(error);
        };
        const record = (usage: NonNullable<ChatChunk["usage"]>) => {
          if (reported) return;
          reported = true;
          budget.inputTokens += usage.promptTokens;
          budget.outputTokens += usage.completionTokens;
          budget.cachedTokens += usage.cachedPromptTokens ?? 0;
          budget.onUsage?.({ attempt, purpose: opts?.purpose ?? "reasoning", usage });
          if (prices) budget.cost += (prices.input * usage.promptTokens + prices.output * usage.completionTokens) / 1000;
        };
        if (!provider.reportsAttempts) onAttempt();
        try {
          for await (const chunk of provider.chat(messages, tools, { ...opts, onAttempt, onAttemptEnd })) {
            if (chunk.type === "done" && chunk.usage) record(chunk.usage);
            yield chunk;
          }
          if (!provider.reportsAttempts) onAttemptEnd();
        } catch (error) {
          if (error instanceof LLMResponseError && error.usage) record(error.usage);
          if (!provider.reportsAttempts) onAttemptEnd(error);
          throw error;
        }
      },
    };
  }
}
