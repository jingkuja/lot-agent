import { describe, expect, it } from "vitest";
import { LLMResponseError } from "../llm/errors.js";
import { RunBudget, RunBudgetError } from "./run-budget.js";
import type { RuntimeObservation } from "./run-state.js";
import type { LLMProvider } from "../types/index.js";

describe("shared model budget", () => {
  it.each([
    { maxLlmAttempts: 3, maxCompressionAttempts: 10, expected: 2 },
    { maxLlmAttempts: 60, maxCompressionAttempts: 2, expected: 2 },
    { maxLlmAttempts: 60, maxCompressionAttempts: undefined, expected: 4 },
    { maxLlmAttempts: 60, maxCompressionAttempts: 0, expected: 0 },
  ])("bounds retries across all summary calls and leaves an answer attempt: %j", async ({ expected, ...limits }) => {
    const budget = new RunBudget({ maxTotalTokens: 5000, ...limits });
    const retrying = budget.wrap({ reportsAttempts: true, async *chat(_messages, _tools, opts) {
      for (let i = 0; i < 10; i++) {
        opts?.onAttempt?.();
        opts?.onAttemptEnd?.(new Error("temporary failure"));
      }
      yield { type: "done" };
    } });
    for (let i = 0; i < 2; i++) {
      const call = retrying.chat([], [], { purpose: "compression" });
      await expect(call[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(RunBudgetError);
    }
    expect(budget.attempts).toBe(expected);
    expect(budget.remainingCompressionAttempts).toBe(0);
    const reasoning = budget.wrap({ async *chat() { yield { type: "done" }; } });
    for await (const _ of reasoning.chat([])) { /* consume */ }
    expect(budget.attempts).toBe(expected + 1);
  });

  it.each([{ maxTotalTokens: 4100 }, { maxCost: 4.1 }])("guards actual output + input costs before compression: %o", async limit => {
    const budget = new RunBudget({ maxLlmAttempts: 60, maxTotalTokens: 10000, tokenPrices: { input: 1, output: 1 }, ...limit });
    const provider = budget.wrap({ effectiveMaxTokens: () => 4096, async *chat() { yield { type: "done" }; } });
    const call = provider.chat([{ role: "user", content: "test" }], [], { purpose: "compression", params: { maxTokens: 512 } });
    await expect(call[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(RunBudgetError);
    expect(budget.attempts).toBe(0);
  });

  it.each([{ maxTotalTokens: 30 }, { maxCost: 0.03 }])("counts compression against the same usage/cost limit: %o", async (limit) => {
    const observations: RuntimeObservation[] = [];
    const budget = new RunBudget({ maxLlmAttempts: 10, maxTotalTokens: 1000,
      tokenPrices: { input: 1, output: 1 }, ...limit }, event => observations.push(event));
    const provider: LLMProvider = { async *chat() {
      yield { type: "done", usage: { promptTokens: 10, completionTokens: 5 } };
    } };
    const reasoning = budget.wrap(provider);
    const compression = budget.wrap(provider);
    for await (const _chunk of reasoning.chat([], [])) { /* consume usage */ }
    for await (const _chunk of compression.chat([], [], { purpose: "compression" })) { /* consume usage */ }
    const next = reasoning.chat([], [])[Symbol.asyncIterator]();
    await expect(next.next()).rejects.toBeInstanceOf(RunBudgetError);
    expect(budget.attempts).toBe(2);
    expect(budget.inputTokens + budget.outputTokens).toBe(30);
    expect(budget.cost).toBeCloseTo(0.03);
    expect(observations.filter(event => event.type === "llm_start").map(event => event.purpose))
      .toEqual(["reasoning", "compression"]);
  });
});

it("applies the actual model price and reports failed-attempt usage once even with both error callbacks", async () => {
  const usages: number[] = [];
  const budget = new RunBudget({ maxLlmAttempts: 5, maxTotalTokens: 5000, tokenPrices: { input: 1, output: 2 } },
    undefined, event => usages.push(event.attempt));
  const usage = { promptTokens: 10, completionTokens: 5 };
  const failed: LLMProvider = { reportsAttempts: true, async *chat(_messages, _tools, opts) {
    opts?.onAttempt?.();
    const error = new LLMResponseError("stream interrupted", usage);
    opts?.onAttemptEnd?.(error);
    throw error;
  } };
  const call = budget.wrap(failed, { input: 0.1, output: 0.2 }).chat([], [], { purpose: "compression" });
  await expect(call[Symbol.asyncIterator]().next()).rejects.toThrow("interrupted");
  const reasoning = budget.wrap({ async *chat() { yield { type: "done", usage }; } });
  for await (const _ of reasoning.chat([])) { /* drain */ }
  expect(usages).toEqual([1, 2]);
  expect(budget.cost).toBeCloseTo(0.022);
});
