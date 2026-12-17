import { randomUUID } from "node:crypto";
import { LLMResponseError } from "./errors.js";
import { gatewayRequestId } from "./gateway-request-id.js";
import { DEFAULT_LLM_HTTP_TIMEOUT_MS } from "./openai.js";
import { withLLMRetry, resolveLLMRetryOptions, isConservativeRetryable, extractErrorHttpStatus, type LLMRetryPolicy } from "./retry.js";
import {
  mediaPartPlaceholder,
  type ChatChunk,
  type ChatOptions,
  type ChatParams,
  type LLMProvider,
  type LLMTool,
  type Message,
} from "../types/index.js";

const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_API_VERSION = "v1beta";

export interface GeminiProviderConfig {
  apiKey: string;
  baseUrl?: string;
  model: string;
  apiVersion?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  retryPolicy?: LLMRetryPolicy;
}

export function buildGeminiUrl(
  baseUrl: string | undefined,
  model: string,
  apiVersion = DEFAULT_GEMINI_API_VERSION,
): string {
  const cleanBase = (baseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, "");
  const cleanModel = model.trim().replace(/^models\//i, "");
  const hasVersion = /\/v\d+(?:beta\d*)?$/i.test(cleanBase);
  const root = hasVersion ? cleanBase : `${cleanBase}/${apiVersion}`;
  return `${root}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
}

/** Recursively removes JSON Schema keywords rejected by Gemini FunctionDeclarations / responseSchema. */
export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return {};
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const skipped = new Set(["$schema", "$defs", "definitions", "additionalProperties", "default", "examples", "title"]);
  for (const [key, value] of Object.entries(src)) {
    if (skipped.has(key) || value === undefined) continue;
    if (key === "const") {
      out.enum = [value];
      continue;
    }
    if (key === "type" && Array.isArray(value)) {
      const nonNull = value.filter((item) => item !== "null");
      if (nonNull.length) out.type = nonNull[0];
      if (value.includes("null")) out.nullable = true;
      continue;
    }
    if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        props[propName] = sanitizeGeminiSchema(propSchema);
      }
      out.properties = props;
      continue;
    }
    if (key === "items") {
      out.items = sanitizeGeminiSchema(value);
      continue;
    }
    if ((key === "anyOf" || key === "oneOf") && Array.isArray(value)) {
      const variants = value
        .filter((v) => !(v && typeof v === "object" && (v as { type?: unknown }).type === "null"))
        .map((v) => sanitizeGeminiSchema(v));
      if (variants.length === 1) Object.assign(out, variants[0]);
      else if (variants.length > 1) out.anyOf = variants;
      if (variants.length < value.length) out.nullable = true;
      continue;
    }
    out[key] = value;
  }
  return out;
}

function parseToolResultPayload(content: Message["content"]): Record<string, unknown> {
  const raw = typeof content === "string"
    ? content
    : content.map((p) => p.text ?? mediaPartPlaceholder(p)).join("\n");
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { result: raw };
  }
}

function toGeminiUserParts(content: Message["content"]): Array<Record<string, unknown>> {
  if (typeof content === "string") return content ? [{ text: content }] : [];
  return content.map((part) => {
    if (part.type === "text") return { text: part.text ?? "" };
    if (part.type === "image" && part.image) {
      const match = /^data:([^;]+);base64,(.*)$/.exec(part.image.url);
      if (match) {
        return { inlineData: { mimeType: match[1], data: match[2] } };
      }
      return { text: `[图片: ${part.image.url}]` };
    }
    return { text: mediaPartPlaceholder(part) };
  });
}

function thinkingConfig(params?: ChatParams): Record<string, unknown> | undefined {
  if (!params) return undefined;
  if (params.reasoning === "off") return { thinkingBudget: 0 };
  if (typeof params.reasoning === "number" && params.reasoning > 0) {
    return { thinkingBudget: params.reasoning, includeThoughts: true };
  }
  if (params.reasoningEffort) {
    return { includeThoughts: true, thinkingLevel: params.reasoningEffort.toUpperCase() };
  }
  return undefined;
}

export function toGeminiRequest(
  messages: Message[],
  model: string,
  tools?: LLMTool[],
  params?: ChatParams,
): Record<string, unknown> {
  const systemTexts: string[] = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  const toolNameById = new Map<string, string>();
  let previousRole: Message["role"] | undefined;

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = typeof msg.content === "string"
        ? msg.content
        : msg.content.map((p) => p.text ?? "").join("");
      if (text) systemTexts.push(text);
      continue;
    }

    if (msg.role === "user") {
      const parts = toGeminiUserParts(msg.content);
      if (parts.length) contents.push({ role: "user", parts });
      previousRole = msg.role;
      continue;
    }

    if (msg.role === "assistant") {
      for (const tc of msg.toolCalls ?? []) {
        toolNameById.set(tc.id, tc.name);
      }
      if (msg.responseState?.model === model && Array.isArray(msg.responseState.items)) {
        const items = msg.responseState.items as Array<Record<string, unknown>>;
        if (items.length) contents.push({ role: "model", parts: items });
        previousRole = msg.role;
        continue;
      }
      const parts: Array<Record<string, unknown>> = [];
      const text = typeof msg.content === "string"
        ? msg.content
        : msg.content.map((p) => p.text ?? "").join("");
      if (text) parts.push({ text });
      for (const tc of msg.toolCalls ?? []) {
        let args: unknown = tc.arguments;
        if (typeof args === "string") {
          try { args = JSON.parse(args); } catch { args = { raw: args }; }
        }
        parts.push({ functionCall: { name: tc.name, args: args ?? {} } });
      }
      if (parts.length) contents.push({ role: "model", parts });
      previousRole = msg.role;
      continue;
    }

    if (msg.role === "tool") {
      const name = (msg.toolCallId ? toolNameById.get(msg.toolCallId) : undefined) || "tool";
      const part = { functionResponse: { name, response: parseToolResultPayload(msg.content) } };
      const last = contents[contents.length - 1];
      if (previousRole === "tool" && last?.role === "user") {
        last.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
      previousRole = msg.role;
      continue;
    }

    throw new Error(`Unsupported role for Gemini: ${msg.role}`);
  }

  const generationConfig: Record<string, unknown> = {};
  if (params?.temperature !== undefined) generationConfig.temperature = params.temperature;
  if (params?.topP !== undefined) generationConfig.topP = params.topP;
  if (params?.maxTokens !== undefined) generationConfig.maxOutputTokens = params.maxTokens;
  if (params?.responseSchema) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseSchema = sanitizeGeminiSchema(params.responseSchema);
  } else if (params?.responseFormat === "json_object") {
    generationConfig.responseMimeType = "application/json";
  }
  const thinking = thinkingConfig(params);
  if (thinking) generationConfig.thinkingConfig = thinking;

  const body: Record<string, unknown> = { contents };
  if (systemTexts.length) {
    body.systemInstruction = { parts: [{ text: systemTexts.join("\n\n") }] };
  }
  if (tools?.length) {
    body.tools = [{
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: sanitizeGeminiSchema(tool.parameters),
      })),
    }];
    body.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
  }
  if (Object.keys(generationConfig).length) {
    body.generationConfig = generationConfig;
  }
  return body;
}

const GEMINI_FINISH_REASONS: Record<string, string> = {
  STOP: "stop",
  MAX_TOKENS: "length",
  SAFETY: "content_filter",
  RECITATION: "content_filter",
  BLOCKLIST: "content_filter",
  PROHIBITED_CONTENT: "content_filter",
  SPII: "content_filter",
  MALFORMED_FUNCTION_CALL: "content_filter",
};

interface GeminiRawPart {
  text?: string;
  thought?: boolean;
  functionCall?: { id?: string; name: string; args?: unknown };
  thoughtSignature?: string;
}

interface GeminiSsePayload {
  candidates?: Array<{
    content?: { parts?: GeminiRawPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
  responseId?: string;
  error?: { code?: number; message?: string; status?: string };
}

export async function* mapGeminiSseStream(
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  model: string,
  onResponseId?: (id: string) => void,
): AsyncIterable<ChatChunk> {
  const decoder = new TextDecoder();
  let buffer = "";
  let finishReason: string | undefined;
  let responseId: string | undefined;
  let usage: ChatChunk["usage"];
  const recordedParts: GeminiRawPart[] = [];
  const toolCalls: NonNullable<ChatChunk["toolCall"]>[] = [];

  const handleData = (raw: string): ChatChunk[] => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "[DONE]") return [];
    const payload = JSON.parse(trimmed) as GeminiSsePayload;
    if (payload.error) {
      throw new LLMResponseError(payload.error.message || payload.error.status || "Gemini stream error", usage);
    }
    if (payload.responseId && payload.responseId !== responseId) {
      responseId = payload.responseId;
      onResponseId?.(responseId);
    }
    const meta = payload.usageMetadata;
    if (meta && (meta.promptTokenCount != null || meta.candidatesTokenCount != null || meta.thoughtsTokenCount != null)) {
      usage = {
        promptTokens: meta.promptTokenCount ?? 0,
        completionTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
        ...(meta.cachedContentTokenCount != null ? { cachedPromptTokens: meta.cachedContentTokenCount } : {}),
      };
    }
    const out: ChatChunk[] = [];
    const candidate = payload.candidates?.[0];
    if (finishReason && (candidate?.content?.parts?.length || (candidate?.finishReason && candidate.finishReason !== finishReason))) {
      throw new LLMResponseError("Gemini returned content or conflicting status after termination", usage);
    }
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    for (const part of candidate?.content?.parts ?? []) {
      recordedParts.push(part);
      if (part.thought && typeof part.text === "string" && part.text) {
        out.push({ type: "thinking", content: part.text });
      } else if (typeof part.text === "string" && part.text) {
        out.push({ type: "text", content: part.text });
      }
      if (part.functionCall?.name) {
        toolCalls.push({
          id: part.functionCall.id || `call_${randomUUID().slice(0, 8)}`,
          name: part.functionCall.name,
          arguments: part.functionCall.args ?? {},
        });
      }
    }
    return out;
  };

  try {
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        for (const emitted of handleData(line.slice(5))) yield emitted;
      }
    }
    buffer += decoder.decode();
    for (const line of buffer.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      for (const emitted of handleData(line.slice(5))) yield emitted;
    }
  } catch (error) {
    if (usage && !(error instanceof LLMResponseError)) {
      throw new LLMResponseError(error instanceof Error ? error.message : String(error), usage);
    }
    throw error;
  }

  if (!finishReason) {
    throw new LLMResponseError("Gemini stream ended before completion (missing finishReason)", usage);
  }
  // Only a provider-confirmed successful terminal may release buffered operations.
  const approved = finishReason === "STOP";
  if (approved) for (const toolCall of toolCalls) yield { type: "tool_call", toolCall };
  const mappedFinish = approved && toolCalls.length ? "tool_calls"
    : Object.hasOwn(GEMINI_FINISH_REASONS, finishReason) ? GEMINI_FINISH_REASONS[finishReason] : "incomplete";
  yield {
    type: "done",
    finishReason: mappedFinish,
    ...(responseId ? { responseId } : {}),
    responseState: { model, items: recordedParts },
    usage,
  };
}

function makeGeminiHttpError(status: number, bodyText: string): Error {
  let message = `Gemini API error HTTP ${status}`;
  let code: string | undefined;
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: unknown; status?: unknown } };
    if (typeof parsed.error?.status === "string") code = parsed.error.status;
    if (typeof parsed.error?.message === "string" && parsed.error.message.trim()) {
      message = `HTTP ${status}: ${parsed.error.message.trim().slice(0, 300)}`;
    }
  } catch {
    // Unstructured bodies stay suppressed to avoid reflecting echoes.
  }
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function isGeminiRetryable(err: unknown, policy?: LLMRetryPolicy): boolean {
  if (err instanceof LLMResponseError) return false;
  if (policy === "conservative") return isConservativeRetryable(err);
  const status = extractErrorHttpStatus(err);
  if (status !== undefined) return status === 429 || status >= 500;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes("429") || msg.includes("timeout") || msg.includes("econnreset") || msg.includes("network");
}

export class GeminiProvider implements LLMProvider {
  readonly reportsAttempts = true;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly config: GeminiProviderConfig) {
    this.fetcher = config.fetch ?? fetch;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_LLM_HTTP_TIMEOUT_MS;
  }

  async *chat(
    messages: Message[],
    tools?: LLMTool[],
    opts?: ChatOptions,
  ): AsyncIterable<ChatChunk> {
    const url = buildGeminiUrl(this.config.baseUrl, this.config.model, this.config.apiVersion);
    const payload = JSON.stringify(toGeminiRequest(messages, this.config.model, tools, opts?.params));
    const retryOpts = resolveLLMRetryOptions(this.config.retryPolicy);

    const createStream = () => {
      const fetcher = this.fetcher;
      const config = this.config;
      const timeoutMs = this.timeoutMs;
      return (async function* () {
        const timeout = AbortSignal.timeout(timeoutMs);
        const signal = opts?.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
        const response = await fetcher(url, {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            ...config.headers,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            "x-goog-api-key": config.apiKey,
          },
          body: payload,
        });
        const reqId = gatewayRequestId(response.headers);
        if (reqId) opts?.onRequestId?.(reqId);
        if (!response.ok) {
          const errText = await response.text().catch(() => "");
          throw makeGeminiHttpError(response.status, errText);
        }
        if (!response.body) {
          throw new LLMResponseError("Gemini response stream body missing");
        }
        yield* mapGeminiSseStream(response.body, config.model, opts?.onResponseId);
      })();
    };

    yield* withLLMRetry(createStream, {
      ...retryOpts,
      isRetryable: (err) => isGeminiRetryable(err, this.config.retryPolicy),
      signal: opts?.signal,
      onAttempt: opts?.onAttempt,
      onAttemptEnd: opts?.onAttemptEnd,
    });
  }
}
