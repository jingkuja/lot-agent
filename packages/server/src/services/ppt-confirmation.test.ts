import { expect, it, vi } from "vitest";
import { ToolExecutor, ToolRegistry, type Tool } from "@lot-agent/core";
import { exportConfirmedPpt } from "./ppt-confirmation.js";

function executor(execute: Tool["execute"]) {
  const toolRegistry = new ToolRegistry();
  toolRegistry.register({ name: "generate_ppt", description: "", parameters: {}, effect: "write", execute });
  const toolContext = { userId: "owner", conversationId: "chat", workingDirectory: "/tmp" };
  return new ToolExecutor({ toolRegistry, toolContext }, ["generate_ppt"], new AbortController().signal);
}

it("exports the exact edited deck once, persists its paired messages and reports zero LLM usage", async () => {
  const deck = { title: "已确认", themePreset: "warm" as const, slides: [{ layout: "content" as const, title: "修改后的结论", bullets: ["保留的事实"] }] };
  const execute = vi.fn(async (_input: unknown) => ({ content: "download" }));
  const repo = { saveAssistantWithToolCalls: vi.fn(), saveToolResult: vi.fn() };
  const events = [];
  for await (const event of exportConfirmedPpt(deck, executor(execute), repo, "chat")) events.push(event);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0][0]).toEqual(deck);
  expect(repo.saveToolResult).toHaveBeenCalledWith("chat", expect.any(String), "download", undefined, undefined);
  expect(events.at(-1)).toMatchObject({ type: "done", totalTokens: 0 });
});

it("persists an uncertain outcome when export throws and does not invite a blind retry", async () => {
  const repo = { saveAssistantWithToolCalls: vi.fn(), saveToolResult: vi.fn() };
  const events = [];
  const run = executor(async () => { throw new Error("disk unavailable"); });
  for await (const event of exportConfirmedPpt({ title: "T", slides: [] }, run, repo, "chat")) events.push(event);
  expect(repo.saveToolResult).toHaveBeenCalledWith("chat", expect.any(String), expect.any(String), true, "unknown_outcome");
  expect(events.at(-1)).toMatchObject({ status: "unknown_outcome" });
});
