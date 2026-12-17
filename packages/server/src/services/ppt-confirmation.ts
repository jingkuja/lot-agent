import { randomUUID } from "node:crypto";
import type { AgentEvent, ToolExecutor } from "@lot-agent/core";
import type { PptDeck } from "@lot-agent/core/presentation";
import type { MessageRepository } from "./message-repository.js";

/** A confirmation is an export action, not another generative model turn. */
export async function* exportConfirmedPpt(
  deck: PptDeck,
  executor: ToolExecutor,
  repository: Pick<MessageRepository, "saveAssistantWithToolCalls" | "saveToolResult">,
  conversationId: string,
): AsyncIterable<AgentEvent> {
  const id = randomUUID();
  const name = "generate_ppt";
  const call = { id, name, arguments: deck };
  await repository.saveAssistantWithToolCalls(conversationId, "", [call]);
  yield { type: "tool_call", id, name, input: deck };
  const result = await executor.execute(call, 1);
  await repository.saveToolResult(conversationId, id, result.content, result.isError, result.errorKind);
  yield { type: "tool_result", toolCallId: id, name, output: result.content, isError: result.isError ?? false, errorKind: result.errorKind };
  const status = result.errorKind === "unknown_outcome" ? "unknown_outcome"
    : result.errorKind === "cancelled" ? "cancelled" : result.isError ? "failed" : "completed";
  yield { type: "done", iterations: 0, llmAttempts: 0, totalTokens: 0, cachedPromptTokens: 0, inputTokens: 0, outputTokens: 0, status };
}
