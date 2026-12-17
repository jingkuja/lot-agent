import type {
  Tool,
  LLMTool,
  ToolResult,
  ToolContext,
  ToolExecConfig,
} from "../types/index.js";
import { DEFAULT_TOOL_EXEC_CONFIG } from "../types/index.js";
import { classifyToolFailure, toolEffect } from "./errors.js";
import { validateToolInput } from "./validate.js";
import { createDeadline, withAbort, abortableDelay } from "../runtime/abort.js";

export class ToolRegistry {
  private tools = new Map<string, Tool>();
  private defaultConfig: ToolExecConfig = { ...DEFAULT_TOOL_EXEC_CONFIG };

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  getAll(): Tool[] {
    return [...this.tools.values()];
  }

  toLLMTools(names?: string[]): LLMTool[] {
    const tools = names !== undefined
      ? this.getAll().filter((t) => names.includes(t.name))
      : this.getAll();
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  }

  setDefaultConfig(config: Partial<ToolExecConfig>): void {
    this.defaultConfig = { ...this.defaultConfig, ...config };
  }

  async execute(
    name: string,
    input: unknown,
    context: ToolContext,
    opts: { signal?: AbortSignal; allowedToolNames?: readonly string[] } = {}
  ): Promise<ToolResult> {
    const prepared = this.prepare(name, input, opts.allowedToolNames);
    return "invoke" in prepared ? prepared.invoke(context, opts.signal) : prepared;
  }

  /** Validate once before recording intent, then invoke that exact tool with the normal timeout/retry policy. */
  prepare(name: string, input: unknown, allowedToolNames?: readonly string[]): ToolResult | {
    tool: Tool;
    invoke(context: ToolContext, signal?: AbortSignal): Promise<ToolResult>;
  } {
    if (allowedToolNames && !allowedToolNames.includes(name)) {
      return { content: `Tool not permitted: ${name}`, isError: true, errorKind: "permission" };
    }
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        content: `Tool not found: ${name}`,
        isError: true,
        errorKind: "not_found",
      };
    }

    const validationErrors = validateToolInput(tool.parameters, input);
    if (validationErrors.length > 0) {
      return {
        content: `Invalid input for tool '${name}': ${validationErrors.join("; ")}`,
        isError: true,
        errorKind: "validation",
      };
    }

    const config = this.mergeConfig(tool);
    return {
      tool,
      invoke: (context, signal) => this.executeWithRetry(tool, input, context, config, signal ?? context.signal),
    };
  }

  private mergeConfig(tool: Tool): ToolExecConfig {
    const overrides = tool.execConfig ?? {};
    return {
      timeoutMs: overrides.timeoutMs ?? this.defaultConfig.timeoutMs,
      retry: {
        maxRetries:
          tool.retrySafe === true ? (overrides.retry?.maxRetries ?? this.defaultConfig.retry.maxRetries) : 0,
        baseDelayMs:
          overrides.retry?.baseDelayMs ??
          this.defaultConfig.retry.baseDelayMs,
        retryableKinds:
          overrides.retry?.retryableKinds ??
          this.defaultConfig.retry.retryableKinds,
      },
    };
  }

  private async executeWithRetry(
    tool: Tool,
    input: unknown,
    context: ToolContext,
    config: ToolExecConfig,
    signal?: AbortSignal
  ): Promise<ToolResult> {
    let lastResult: ToolResult | null = null;

    for (let attempt = 0; attempt <= config.retry.maxRetries; attempt++) {
      if (signal?.aborted) return abortedResult(tool.name);

      // Execute with timeout
      const result = await this.executeWithTimeout(
        tool,
        input,
        context,
        config.timeoutMs,
        signal
      );

      // Success — return immediately
      if (!result.isError) return result;

      lastResult = result;

      // Don't retry once the run is aborting.
      if (signal?.aborted) return result;

      // Check if retryable
      const kind = result.errorKind ?? "unknown";
      if (!config.retry.retryableKinds.includes(kind)) break;

      // Last attempt — don't wait
      if (attempt >= config.retry.maxRetries) break;

      // Exponential backoff with jitter
      const delay =
        config.retry.baseDelayMs * Math.pow(2, attempt) +
        Math.random() * 500;
      try {
        await abortableDelay(Math.min(result.retryAfterMs ?? delay, 10_000), signal);
      } catch { return abortedResult(tool.name); }
    }

    // All retries exhausted — return last error with structured info
    return lastResult!;
  }

  private async executeWithTimeout(
    tool: Tool,
    input: unknown,
    context: ToolContext,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<ToolResult> {
    const attempt = createDeadline(timeoutMs, signal);
    try {
      attempt.signal.throwIfAborted();
      const result = await withAbort(Promise.resolve().then(() => {
        attempt.signal.throwIfAborted();
        return tool.execute(input, { ...context, signal: attempt.signal });
      }), attempt.signal);
      if (!result || typeof result.content !== "string") throw new Error("Invalid tool result");
      if (result.isError && toolEffect(tool) === "write" && ["network", "timeout", "cancelled", "unknown"].includes(result.errorKind ?? "unknown")) {
        return { ...result, content: `${result.content}. Outcome unknown; verify before repeating this write.`, errorKind: "unknown_outcome" };
      }
      return result;
    } catch (error) {
      if (attempt.signal.aborted) {
        const uncertain = toolEffect(tool) === "write";
        return {
          content: uncertain
            ? `Tool '${tool.name}' ${attempt.timedOut ? "timed out" : "was cancelled"}; outcome unknown, do not repeat this write without verifying its result.`
            : `Tool '${tool.name}' ${attempt.timedOut ? "timed out" : "was cancelled"}`,
          isError: true,
          errorKind: uncertain ? "unknown_outcome" : attempt.timedOut ? "timeout" : "cancelled",
        };
      }
      const result = classifyToolFailure(error, `Tool '${tool.name}' error`);
      if (toolEffect(tool) === "write" && ["network", "timeout", "cancelled", "unknown"].includes(result.errorKind ?? "unknown")) {
        return { ...result, content: `${result.content}. Outcome unknown; verify before repeating this write.`, errorKind: "unknown_outcome" };
      }
      return result;
    } finally {
      attempt.dispose();
    }
  }


}

function abortedResult(toolName: string): ToolResult {
  return { content: `Tool '${toolName}' cancelled before execution`, isError: true, errorKind: "cancelled" };
}
