import { describe, expect, it, vi } from "vitest";
import { Agent, type AgentEvent } from "./agent.js";
import { ToolRegistry } from "../tools/registry.js";
import { createDeadline } from "../runtime/abort.js";
import { withLLMRetry } from "../llm/retry.js";
import { LLMResponseError } from "../llm/errors.js";
import type { LLMProvider, ToolResult } from "../types/index.js";

const done = { type: "done" as const, usage: { promptTokens: 10, completionTokens: 5 } };
async function drain(events: AsyncIterable<AgentEvent>) { const result = []; for await (const e of events) result.push(e); return result; }
function ctx(llm: LLMProvider, toolRegistry = new ToolRegistry()) { return { llm, toolRegistry, toolContext: { workingDirectory: "/tmp" } }; }

describe("run execution state", () => {
  it("preserves a parent timeout instead of reporting user cancellation", async () => {
    const parent = createDeadline(10);
    try {
      const events = await drain(new Agent().run("hello", ctx({ async *chat() { await new Promise(() => {}); } }), [], { signal: parent.signal }));
      expect(events.at(-1)).toMatchObject({ status: "timed_out" });
    } finally { parent.dispose(); }
  });

  it("rejects an empty successful provider response", async () => {
    const events = await drain(new Agent().run("hello", ctx({ async *chat() { yield done; } })));
    expect(events.at(-1)).toMatchObject({ status: "empty_response" });
  });

  it("ends repeated observations before exhausting twenty model calls", async () => {
    const registry = new ToolRegistry();
    const execute = vi.fn(async () => ({ content: "same evidence" }));
    registry.register({ name: "lookup", description: "", parameters: {}, effect: "read", cacheable: true, execute });
    const chat = vi.fn(async function* () {
      yield { type: "tool_call" as const, toolCall: { id: "a", name: "lookup", arguments: {} } }; yield done;
    });
    const events = await drain(new Agent().run("research", ctx({ chat }, registry)));
    expect(events.at(-1)).toMatchObject({ status: "stalled" });
    expect(chat).toHaveBeenCalledTimes(3);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("counts provider retries in the same run budget and traces tool-only generations", async () => {
    const request = vi.fn(async function* () { throw new Error("429"); yield done; });
    const llm: LLMProvider = { reportsAttempts: true, async *chat(_m, _t, opts) {
      yield* withLLMRetry(request, { maxRetries: 5, baseDelayMs: 0, onAttempt: opts?.onAttempt, onAttemptEnd: opts?.onAttemptEnd });
    } };
    const observe = vi.fn();
    const events = await drain(new Agent({ maxLlmAttempts: 2 }).run("hi", { ...ctx(llm), observe }));
    expect(request).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({ status: "budget_exhausted", llmAttempts: 2 });
    expect(observe.mock.calls.filter(([e]) => e.type === "llm_start")).toHaveLength(2);
  });

  it("requires durable intent before executing and records result before yielding it", async () => {
    const order: string[] = [];
    const registry = new ToolRegistry();
    registry.register({ name: "write", description: "", parameters: {}, execute: async (_i, context) => {
      expect(context.operationId).toBe("operation-1"); order.push("execute"); return { content: "created" };
    } });
    const journal = { start: vi.fn(async () => { order.push("intent"); return { operationId: "operation-1" }; }),
      finish: vi.fn(async () => { order.push("result"); }) };
    const llm: LLMProvider = { async *chat() { yield { type: "tool_call", toolCall: { id: "a", name: "write", arguments: {} } }; yield done; } };
    for await (const event of new Agent({ maxIterations: 1 }).run("create", { ...ctx(llm, registry), journal })) {
      if (event.type === "tool_result") order.push("event");
    }
    expect(order).toEqual(["intent", "execute", "result", "event"]);
    journal.start.mockRejectedValueOnce(new Error("DB unavailable"));
    order.length = 0;
    await drain(new Agent().run("create", { ...ctx(llm, registry), journal }));
    expect(order).not.toContain("execute");
  });

  it("does not replay an unresolved operation from an earlier request", async () => {
    const execute = vi.fn(async () => ({ content: "written" }));
    const registry = new ToolRegistry();
    registry.register({ name: "write", description: "", parameters: {}, execute });
    const result: ToolResult = { content: "verify operation-1", isError: true, errorKind: "unknown_outcome" };
    const llm: LLMProvider = { async *chat() { yield { type: "tool_call", toolCall: { id: "a", name: "write", arguments: {} } }; yield done; } };
    const events = await drain(new Agent().run("retry", { ...ctx(llm, registry), journal: {
      start: async () => ({ operationId: "operation-1", result }), finish: vi.fn(),
    } }));
    expect(execute).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({ status: "unknown_outcome" });
  });
});

it.each([undefined, "receipt", "artifact"] as const)("requires a visible answer after evidence, delivery=%s", async delivery => {
  const registry = new ToolRegistry();
  registry.register({ name: "task", description: "", parameters: {}, effect: delivery ? "write" : "read",
    execute: async () => ({ content: "result", delivery }) });
  let turn = 0;
  const llm: LLMProvider = { async *chat() {
    if (!turn++) yield { type: "tool_call", toolCall: { id: "a", name: "task", arguments: {} } };
    yield done;
  } };
  const events = await drain(new Agent().run("question", ctx(llm, registry)));
  expect(events.at(-1)).toMatchObject({ status: delivery ? "completed" : "empty_response" });
});

it.each([
  { delivery: "receipt", sameRound: false, answer: "" },
  { delivery: "artifact", sameRound: true, answer: "  " },
  { delivery: "receipt", sameRound: false, answer: "The task was submitted, but lookup failed." },
] as const)("requires an explanation for a failed step after a delivery: %j", async ({ delivery, sameRound, answer }) => {
  const registry = new ToolRegistry();
  registry.register({ name: "deliver", description: "", parameters: {}, effect: "write",
    execute: async () => ({ content: "saved", delivery }) });
  registry.register({ name: "lookup", description: "", parameters: {}, effect: "read",
    execute: async () => ({ content: "lookup failed", isError: true }) });
  let turn = 0;
  const llm: LLMProvider = { async *chat() {
    if (!turn) yield { type: "tool_call", toolCall: { id: "a", name: "deliver", arguments: {} } };
    if (turn === (sameRound ? 0 : 1)) yield { type: "tool_call", toolCall: { id: "b", name: "lookup", arguments: {} } };
    if (turn++ > (sameRound ? 0 : 1) && answer) yield { type: "text", content: answer };
    yield done;
  } };
  const events = await drain(new Agent().run("deliver, then check", ctx(llm, registry)));
  expect(events.filter(e => e.type === "tool_result").map(e => e.isError)).toEqual([false, true]);
  expect(events.filter(e => e.type === "error")).toHaveLength(answer.trim() ? 0 : 1);
  expect(events.at(-1)).toMatchObject({ status: answer.trim() ? "completed" : "empty_response" });
});

describe("compression and reasoning share a run budget", () => {
  const history = [{ role: "user" as const, content: "文".repeat(11_000) }, { role: "assistant" as const, content: "ok" }];
  const contextConfig = { budget: { total: 10_000 } };
  function model() {
    return { chat: vi.fn<LLMProvider["chat"]>(async function* () { yield { type: "text", content: "ok" }; yield done; }) };
  }

  it("skips an unaffordable many-chunk fold before spending any attempts and preserves the question", async () => {
    const summary = model();
    const llm = model();
    const longHistory = Array.from({ length: 240 }, (_, i) => ({ role: i % 2 ? "assistant" as const : "user" as const, content: "文".repeat(2000) }));
    const agent = new Agent({ resolveCompressor: async () => ({ llm: summary, window: 8192 }), contextConfig: { budget: { total: 120_000 } } });
    const events = await drain(agent.run("latest", ctx(llm), longHistory));
    expect(summary.chat).not.toHaveBeenCalled();
    expect(agent.getContextSummaryState()).toBeUndefined();
    expect(llm.chat.mock.calls[0][0].at(-1)).toMatchObject({ role: "user", content: "latest" });
    expect(events.at(-1)).toMatchObject({ status: "completed", llmAttempts: 1 });
  });

  it.each([1, 2])("keeps the last of %i attempts for reasoning", async maxLlmAttempts => {
    const summary = model();
    const resolveCompressor = vi.fn(async () => ({ llm: summary, window: 8192 }));
    const agent = new Agent({ contextConfig, resolveCompressor, maxLlmAttempts });
    const llm = model();
    const events = await drain(agent.run("latest", ctx(llm), history));
    expect(resolveCompressor).toHaveBeenCalledTimes(maxLlmAttempts - 1);
    expect(summary.chat).toHaveBeenCalledTimes(maxLlmAttempts - 1);
    expect(llm.chat).toHaveBeenCalledOnce();
    expect(events.at(-1)).toMatchObject({ status: "completed", llmAttempts: maxLlmAttempts, totalTokens: maxLlmAttempts * 15 });
  });

  it("resolves only on demand and degrades to truncation without exposing configuration errors", async () => {
    const resolveCompressor = vi.fn(async () => { throw new Error("secret"); });
    const agent = new Agent({ contextConfig, resolveCompressor });
    await drain(agent.run("short", ctx(model())));
    expect(resolveCompressor).not.toHaveBeenCalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const events = await drain(agent.run("latest", ctx(model()), history));
      expect(events.at(-1)).toMatchObject({ status: "completed", llmAttempts: 1 });
      expect(resolveCompressor).toHaveBeenCalledOnce();
      expect(JSON.stringify([warn.mock.calls, events])).not.toContain("secret");
    } finally { warn.mockRestore(); }
  });

  it("collects usage reported during summary cancellation before closing the run", async () => {
    const controller = new AbortController();
    const compressor: LLMProvider = { async *chat() {
      controller.abort();
      await new Promise(resolve => setTimeout(resolve, 5));
      throw new LLMResponseError("closed", done.usage);
    } };
    const llm = model();
    const agent = new Agent({ contextConfig: { ...contextConfig, compressor } });
    const events = await drain(agent.run("latest", ctx(llm), history, { signal: controller.signal }));
    expect(llm.chat).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({ status: "cancelled", llmAttempts: 1, totalTokens: 15 });
  });
});

it.each([false, true])("detects a two-step cycle only while evidence stays unchanged, changing=%s", async changing => {
  const registry = new ToolRegistry();
  let turn = 0;
  registry.register({ name: "lookup", description: "", parameters: {}, effect: "read",
    execute: async () => ({ content: changing ? String(turn) : "same" }) });
  const llm: LLMProvider = { async *chat() {
    if (++turn <= 8) yield { type: "tool_call", toolCall: { id: String(turn), name: "lookup", arguments: { page: turn % 2 } } };
    else yield { type: "text", content: "answer" };
    yield done;
  } };
  const events = await drain(new Agent().run("research", ctx(llm, registry)));
  expect(events.at(-1)).toMatchObject(changing ? { status: "completed", iterations: 9 } : { status: "stalled", iterations: 6 });
});

it("rejects forbidden and malformed writes before intent recording and never caches explicit writes", async () => {
  const registry = new ToolRegistry();
  const execute = vi.fn(async () => ({ content: "written" }));
  registry.register({ name: "write", description: "", parameters: { type: "object", required: ["x"] }, cacheable: true, effect: "write", execute });
  const journal = { start: vi.fn(async () => ({ operationId: "id" })), finish: vi.fn() };
  const llm: LLMProvider = { async *chat() {
    for (const [id, name, args] of [["a", "forbidden", {}], ["b", "write", {}], ["c", "write", { x: 1 }], ["d", "write", { x: 1 }]] as const) {
      yield { type: "tool_call", toolCall: { id, name, arguments: args } };
    }
    yield done;
  } };
  const events = await drain(new Agent({ maxIterations: 1 }).run("write", { ...ctx(llm, registry), journal }));
  expect(events.filter(e => e.type === "tool_result" && e.isError)).toHaveLength(2);
  expect(journal.start).toHaveBeenCalledTimes(2);
  expect(execute).toHaveBeenCalledTimes(2);
});
