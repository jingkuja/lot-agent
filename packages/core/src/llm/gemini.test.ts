import { describe, expect, it, vi } from "vitest";
import { Agent } from "../agent/agent.js";
import { ToolRegistry } from "../tools/registry.js";
import type { ChatChunk } from "../types/index.js";
import { buildGeminiUrl, GeminiProvider, toGeminiRequest } from "./gemini.js";

function sseStream(events: unknown[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      }
      controller.close();
    },
  });
}

async function collect(iter: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const out: ChatChunk[] = [];
  for await (const chunk of iter) out.push(chunk);
  return out;
}

describe("buildGeminiUrl", () => {
  it("appends v1beta when version segment is missing", () => {
    expect(buildGeminiUrl("https://generativelanguage.googleapis.com", "gemini-2.5-pro"))
      .toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse");
  });

  it("does not duplicate version suffix when baseUrl already contains v1beta or v1", () => {
    expect(buildGeminiUrl("https://proxy.example.com/v1beta/", "models/gemini-2.5-flash"))
      .toBe("https://proxy.example.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse");
    expect(buildGeminiUrl("https://proxy.example.com/v1", "gemini-2.5-flash"))
      .toBe("https://proxy.example.com/v1/models/gemini-2.5-flash:streamGenerateContent?alt=sse");
  });
});

describe("toGeminiRequest", () => {
  it("maps system instructions, inline base64 images, tool results and strips unsupported JSON schema keys", () => {
    const req = toGeminiRequest(
      [
        { role: "system", content: "You are concise." },
        {
          role: "user",
          content: [
            { type: "text", text: "Check this image" },
            { type: "image", image: { mediaType: "image/png", url: "data:image/png;base64,AQI=" } },
          ],
        },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "tc-1", name: "lookup", arguments: { q: "tea" } }],
        },
        { role: "tool", toolCallId: "tc-1", content: '{"ok":true}' },
      ],
      "gemini-2.5-pro",
      [
        {
          name: "lookup",
          description: "Search catalog",
          parameters: {
            $schema: "http://json-schema.org/draft-07/schema#",
            type: "object",
            additionalProperties: false,
            properties: { q: { type: ["string", "null"] } },
          },
        },
      ],
      { temperature: 0.2, maxTokens: 1024, reasoning: 2048 },
    );

    expect(req.systemInstruction).toEqual({ parts: [{ text: "You are concise." }] });
    expect((req.contents as unknown[])[0]).toEqual({
      role: "user",
      parts: [{ text: "Check this image" }, { inlineData: { mimeType: "image/png", data: "AQI=" } }],
    });
    expect((req.contents as unknown[])[2]).toEqual({
      role: "user",
      parts: [{ functionResponse: { name: "lookup", response: { ok: true } } }],
    });
    expect(req.tools).toEqual([
      {
        functionDeclarations: [
          {
            name: "lookup",
            description: "Search catalog",
            parameters: {
              type: "object",
              properties: { q: { type: "string", nullable: true } },
            },
          },
        ],
      },
    ]);
    expect(req.generationConfig).toEqual({
      temperature: 0.2,
      maxOutputTokens: 1024,
      thinkingConfig: { thinkingBudget: 2048, includeThoughts: true },
    });
  });

  it("replays responseState parts (including thoughtSignature) verbatim for same model", () => {
    const rawItems = [
      { functionCall: { name: "search", args: { q: "x" } }, thoughtSignature: "sig-abc" },
    ];
    const req = toGeminiRequest(
      [
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "c1", name: "search", arguments: { q: "x" } }],
          responseState: { model: "gemini-2.5-pro", items: rawItems },
        },
        { role: "tool", toolCallId: "c1", content: "done" },
      ],
      "gemini-2.5-pro",
    );
    expect((req.contents as Array<{ parts: unknown[] }>)[0].parts).toEqual(rawItems);
    expect((req.contents as Array<{ parts: unknown[] }>)[1].parts).toEqual([
      { functionResponse: { name: "search", response: { result: "done" } } },
    ]);
  });
});

describe("GeminiProvider", () => {
  it("streams thinking, text, tool calls, usage and responseState using x-goog-api-key", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        sseStream([
          {
            responseId: "resp-1",
            candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: "Hello " }] } }],
          },
          {
            candidates: [
              {
                content: { parts: [{ functionCall: { name: "lookup", args: { q: "a" } }, thoughtSignature: "sig-1" }] },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 3, cachedContentTokenCount: 2 },
          },
        ]),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );

    const provider = new GeminiProvider({ apiKey: "g-secret", model: "gemini-2.5-pro", fetch: fetcher });
    const chunks = await collect(provider.chat([{ role: "user", content: "hi" }]));

    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("g-secret");
    expect(chunks.map((c) => c.type)).toEqual(["thinking", "text", "tool_call", "done"]);
    expect(chunks[2]).toMatchObject({ type: "tool_call", toolCall: { name: "lookup", arguments: { q: "a" } } });
    expect(chunks[3]).toMatchObject({
      type: "done",
      finishReason: "tool_calls",
      responseId: "resp-1",
      usage: { promptTokens: 10, completionTokens: 7, cachedPromptTokens: 2 },
    });
  });

  it("honors retryPolicy none and retries HTTP 429 on default", async () => {
    const failing = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ error: { message: "rate limited", status: "RESOURCE_EXHAUSTED" } }), { status: 429 }));
    const noRetry = new GeminiProvider({ apiKey: "g", model: "gemini-2.5-flash", fetch: failing, retryPolicy: "none" });
    await expect(collect(noRetry.chat([{ role: "user", content: "hi" }]))).rejects.toMatchObject({ status: 429 });
    expect(failing).toHaveBeenCalledTimes(1);

    const retried = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "busy" } }), { status: 429 }))
      .mockResolvedValueOnce(new Response(sseStream([{ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }]), { status: 200 }));
    const withRetry = new GeminiProvider({ apiKey: "g", model: "gemini-2.5-flash", fetch: retried, retryPolicy: "default" });
    const out = await collect(withRetry.chat([{ role: "user", content: "hi" }]));
    expect(retried).toHaveBeenCalledTimes(2);
    expect(out[0]).toEqual({ type: "text", content: "ok" });
  });
});

it.each([undefined, "MAX_TOKENS", "SAFETY", "OTHER"])("never commits a Gemini write without STOP (%s)", async finishReason => {
  const registry = new ToolRegistry();
  const execute = vi.fn(async () => ({ content: "created" }));
  registry.register({ name: "create", description: "", effect: "write", parameters: {}, execute });
  const llm = new GeminiProvider({
    model: "fixture", apiKey: "fixture", fetch: async () => new Response(sseStream([{
      candidates: [{ content: { parts: [{ functionCall: { name: "create", args: {} } }] }, finishReason }],
      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2 },
    }])),
  });
  const events = [];
  for await (const e of new Agent({ maxIterations: 1 }).run("create", { llm, toolRegistry: registry, toolContext: { workingDirectory: "." } })) events.push(e);
  expect(execute).not.toHaveBeenCalled();
  expect(events.at(-1)).toMatchObject({ status: "failed", totalTokens: 10 });
});

it("rejects a Gemini text stream that stops between frames", async () => {
  const llm = new GeminiProvider({ model: "fixture", apiKey: "fixture", fetch: async () =>
    new Response(sseStream([{ candidates: [{ content: { parts: [{ text: "partial" }] } }] }])) });
  await expect(collect(llm.chat([]))).rejects.toThrow(/missing finishReason/);
});
