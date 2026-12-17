import type { AgentContext } from "./agent.js";
import type { ToolCall, ToolResult } from "../types/index.js";
import { toolEffect } from "../tools/errors.js";
import { createDeadline, withAbort } from "../runtime/abort.js";
import { stableStringify } from "./progress.js";

type ExecutionContext = Pick<AgentContext, "toolRegistry" | "toolContext" | "journal" | "observe">;

/** One executor per run. Only explicitly cacheable reads share results, never writes or interactions. */
export class ToolExecutor {
  private readonly successful = new Map<string, ToolResult>();
  private readonly pending = new Map<string, Promise<ToolResult>>();

  constructor(
    private readonly context: ExecutionContext,
    private readonly allowed: readonly string[],
    private readonly signal: AbortSignal,
  ) {}

  async execute(call: ToolCall, iteration: number): Promise<ToolResult> {
    const { toolRegistry, journal, toolContext, observe } = this.context;
    const { signal } = this;
    signal.throwIfAborted();
    const prepared = toolRegistry.prepare(call.name, call.arguments, this.allowed);
    if (!("invoke" in prepared)) return prepared;
    const effect = toolEffect(prepared.tool);
    const key = effect === "read" && prepared.tool.cacheable ? `${call.name}:${stableStringify(call.arguments)}` : undefined;
    if (key) {
      const cached = this.successful.get(key);
      if (cached) {
        observe?.({ type: "cache_hit", toolName: call.name });
        return {
          ...cached, isError: false,
          content: `[skipped duplicate call: an identical ${call.name} call already succeeded earlier in this turn — reusing that result. Do not call it again.]\n\n${cached.content}`,
        };
      }
      const pending = this.pending.get(key);
      if (pending) return pending;
    }

    const invoke = async (): Promise<ToolResult> => {
      const entry = journal ? await withAbort(journal.start(call, iteration, effect, signal), signal) : undefined;
      if (entry?.result) return entry.result;
      // The registry checks cancellation again immediately before execution.
      const result = await prepared.invoke({ ...toolContext, operationId: entry?.operationId }, signal);
      if (entry && journal) {
        // A cancelled run can still have committed a write. Allow a short, independent window to record its outcome.
        const cleanup = createDeadline(2000, effect === "write" ? undefined : signal);
        try {
          await withAbort(journal.finish(entry.operationId, result, cleanup.signal), cleanup.signal);
        } catch (error) {
          if (effect !== "write") throw error;
          return {
            content: `Operation ${entry.operationId} may have committed but its result could not be saved. Verify before repeating.`,
            isError: true, errorKind: "unknown_outcome",
          };
        } finally { cleanup.dispose(); }
      }
      return result;
    };

    if (!key) return invoke();
    const work = invoke();
    this.pending.set(key, work);
    try {
      const result = await work;
      if (!result.isError) this.successful.set(key, result);
      return result;
    } finally {
      this.pending.delete(key);
    }
  }
}
