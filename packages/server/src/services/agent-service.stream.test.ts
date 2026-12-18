import { describe, it, expect, vi } from "vitest";
import { GeminiProvider, SkillLoader, ToolRegistry } from "@lot-agent/core";
import type { ChatChunk, Message } from "@lot-agent/core";
import type { FeishuService } from "../feishu/service.js";
import { AgentService } from "./agent-service.js";
import { registerAgentExtension } from "./agent-extensions.js";
import type { AttachmentRef } from "./attachment-extractor.js";
import type { MessageRepository } from "./message-repository.js";
import type { Tool } from "@lot-agent/core";

/** LLM that replays a script of chunk-lists; one list per chat() call. */
function scriptedLLM(script: ChatChunk[][], calls: Message[][] = []) {
  let i = 0;
  return {
    async *chat(_messages: Message[]): AsyncIterable<ChatChunk> {
      calls.push(structuredClone(_messages));
      const chunks =
        script[i++] ?? [{ type: "done", usage: { promptTokens: 1, completionTokens: 1 } }];
      for (const c of chunks) yield c;
    },
  };
}

/** Two parallel-safe same-name tool calls, then a plain-text closing turn. */
function parallelSameNameScript(): ChatChunk[][] {
  return [
    [
      { type: "tool_call", toolCall: { id: "a", name: "fetchy", arguments: { u: 1 } } },
      { type: "tool_call", toolCall: { id: "b", name: "fetchy", arguments: { u: 2 } } },
      { type: "done", usage: { promptTokens: 7, completionTokens: 3 } },
    ],
    [
      { type: "text", content: "done" },
      { type: "done", usage: { promptTokens: 5, completionTokens: 2 } },
    ],
  ];
}

/** streamAgentResponse 的最小假 this:只带该方法用到的依赖。 */
function fakeService(opts: {
  script: ChatChunk[][];
  conversationModel?: string | null;
  conversationMetadata?: Record<string, unknown>;
  apiKey?: string;
  catalogModels?: string[];
}) {
  const calls: Message[][] = [];
  const registry = new ToolRegistry();
  registry.register({
    name: "fetchy",
    description: "parallel-safe test tool",
    parameters: {},
    parallelSafe: true,
    async execute(input: unknown) {
      return { content: `out-${(input as { u: number }).u}` };
    },
  });

  const repo = {
    saveUserMessage: vi.fn(async () => "um1"),
    loadHistory: vi.fn(async () => []),
    saveAssistantWithToolCalls: vi.fn(async () => "am1"),
    saveToolResult: vi.fn(async () => {}),
    saveFinalAssistant: vi.fn(async () => {}),
  };
  const usageMeter = { record: vi.fn(async () => 0.01) };
  const recorder = {
    start: vi.fn(),
    startLlmSpan: vi.fn(),
    endLlmSpan: vi.fn(),
    startToolSpan: vi.fn(),
    endToolSpan: vi.fn(),
    finish: vi.fn(async () => {}),
    traceObject: { metadata: {} as Record<string, unknown> },
  };

  const fake = {
    agentRegistry: {
      get: () => ({
        id: "general",
        name: "通用助手",
        type: "general",
        description: "",
        systemPrompt: "sys",
        toolNames: ["fetchy"],
        defaultModelId: "m-default",
      }),
    },
    messageRepo: repo,
    skillLoader: new SkillLoader(),
    db: {
      getConversation: vi.fn(async () => ({
        id: "c1",
        model: opts.conversationModel ?? null,
        metadata: opts.conversationMetadata ?? {},
      })),
      setConversationModel: vi.fn(async () => {}),
      getUserApiKey: vi.fn(async () => opts.apiKey ?? null),
      mergeConversationMetadata: vi.fn(async () => {}),
    },
    providerFactory: { llm: vi.fn(() => scriptedLLM(opts.script, calls)) },
    getUserModelCatalog: vi.fn(async () => ({ llm: (opts.catalogModels ?? []).map(id => ({ id })) })),
    modelRegistry: {
      getProvider: () => scriptedLLM(opts.script, calls),
      getConfig: () => undefined,
    },
    agentConfig: {},
    llmConfig: {
      default: "openai",
      openai: { model: "m-env" },
      anthropic: { model: "m-env-anthropic" },
    },
    toolRegistry: registry,
    memoryAdapter: {
      async get() { return undefined; },
      async set() {},
      async delete() {},
      async list() { return []; },
      async search() { return []; },
    },
    sessionBackend: undefined,
    jobQueue: { enqueue: vi.fn(async () => "job1") },
    resolveUtilityLLM: vi.fn(async () => ({ usedModelId: "deepseek-v4.1-flash", llm: scriptedLLM(opts.script, calls) })),
    resolveUtilityCompressor: vi.fn(async () => ({ usedModelId: "utility", llm: scriptedLLM([]) })),
    usageMeter,
    traceRecorderFactory: () => recorder,
    streamAgentResponse: AgentService.prototype.streamAgentResponse,
  };
  return { fake: fake as unknown as AgentService, repo, usageMeter, calls, recorder };
}

async function drain(events: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const e of events) out.push(e);
  return out;
}

describe("standalone chat video generation", () => {
  function setup() {
    const { fake, repo, calls } = fakeService({
      script: [[
        { type: "text", content: "我不能直接生成视频文件，只能给出提示词。" },
        { type: "done", usage: { promptTokens: 1, completionTokens: 1 } },
      ]],
    });
    const execute = vi.fn<Tool["execute"]>().mockResolvedValue({ content: '{"status":"queued","taskId":"job"}' });
    fake.toolRegistry.register({ name: "generate_video", description: "Generate a video", parameters: { type: "object" }, effect: "write", execute });
    const definition = fake.agentRegistry.get("general")!;
    vi.spyOn(fake.agentRegistry, "get").mockReturnValue({ ...definition, id: "general", toolNames: ["generate_video"] });
    const run = (prompt: string, opts?: Parameters<AgentService["streamAgentResponse"]>[6]) =>
      drain(fake.streamAgentResponse("c1", prompt, "general", "u1", [], undefined, opts));
    return { run, execute, repo, calls, fake };
  }

  it("submits an explicit video request once in general without a text-only response", async () => {
    const { run, execute, repo, calls } = setup();
    const prompt = "请生成一个8秒的小胖跳舞视频，1080P，9:16";
    const events = await run(prompt);
    expect(repo.loadHistory).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][0]).toEqual({ prompt, durationSec: 8, resolution: "1080p", ratio: "9:16" });
    expect(events.map(event => (event as { type: string }).type)).toEqual(["tool_call", "tool_result", "text", "done"]);
    expect(repo.saveToolResult).toHaveBeenCalledOnce();
    expect(repo.saveFinalAssistant).toHaveBeenCalledWith("c1", "已提交视频生成，请查看下方生成卡片。", [], undefined,
      expect.objectContaining({ status: "completed" }));
    expect(calls).toHaveLength(0);
  });

  it.each([
    "生成一个小胖跳舞的视频提示词", "制作一份关于短视频，内容是小胖跳舞的策划", "生成两个小胖跳舞视频", "生成这个视频", "请生成一个视频",
  ])("leaves ambiguous or text deliverables with the model: %s", async prompt => {
    const { run, execute, calls } = setup();
    await run(prompt);
    expect(execute).not.toHaveBeenCalled();
    expect(JSON.stringify(calls[0])).not.toContain("call generate_video to submit it");
  });

  it("allows explicit multi-clip requests only through the model with numbered outputs", async () => {
    const { run, execute, calls } = setup();
    await run("生成两段小胖跳舞视频");
    expect(execute).not.toHaveBeenCalled();
    expect(JSON.stringify(calls[0])).toContain("call generate_video to submit it");
    expect(JSON.stringify(calls[0])).toContain("2 videos");
  });

  it.each([
    "生成一个小猫跳舞视频，等我确认后再生成", "生成一个小猫跳舞视频，暂时别提交", "生成一个小猫跳舞视频，先问我确认再提交",
    "Make a video of a cat, wait for my approval before submitting.", "Create a video of a cat but don't submit yet",
  ])("keeps deferred generation out of both execution paths: %s", async prompt => {
    const { run, execute, calls, fake } = setup();
    const llm = scriptedLLM([[
      { type: "tool_call", toolCall: { id: "a", name: "generate_video", arguments: { prompt } } },
      { type: "done" },
    ], [{ type: "text", content: "waiting" }, { type: "done" }]], calls);
    vi.spyOn(fake.modelRegistry, "getProvider").mockReturnValue(llm);
    await run(prompt);
    expect(execute).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[0])).not.toContain("call generate_video to submit it");
  });

  it("keeps an unapproved request on hold across edits and releases only the confirmed media type", async () => {
    const { run, fake, execute } = setup();
    const metadata = { mediaHold: { sourceMessageId: "prior", video: true, image: false } };
    Object.assign(fake.db, { getConversation: async () => ({ metadata }) });
    const llm = scriptedLLM(Array.from({ length: 4 }, () => ([
      [{ type: "tool_call", toolCall: { id: "a", name: "generate_video", arguments: { prompt: "a black cat" } } }, { type: "done" }],
      [{ type: "text", content: "ok" }, { type: "done" }],
    ] as ChatChunk[][])).flat());
    vi.spyOn(fake.modelRegistry, "getProvider").mockReturnValue(llm);
    await run("把猫改成黑色");
    await run("确认之前先别生成");
    await run("确认生成图片");
    expect(execute).not.toHaveBeenCalled();
    await run("确认生成");
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][1].mediaGrant).toEqual({ sourceMessageId: "prior", image: 0, video: 1, confirmed: true });
    expect(fake.db.mergeConversationMetadata).not.toHaveBeenCalledWith("c1", { mediaHold: null }, undefined);
  });

  it("respects channel restrictions and does not advertise a blocked video tool", async () => {
    const { run, execute, calls } = setup();
    await run("生成一个小胖跳舞的视频", { channel: "feishu" });
    expect(execute).not.toHaveBeenCalled();
    expect(JSON.stringify(calls[0])).not.toContain("generate_video");
  });

  it("does not report a submission or retry when the video model is unavailable", async () => {
    const { run, execute, repo, calls } = setup();
    execute.mockResolvedValueOnce({ content: "当前账号无法使用 spacebunny 视频模型", isError: true, errorKind: "permission" });
    const events = await run("生成一个小胖跳舞的视频");
    expect(events.at(-1)).toMatchObject({ type: "done", status: "failed" });
    expect(repo.saveFinalAssistant).toHaveBeenCalledWith("c1", "当前账号无法使用 spacebunny 视频模型", [], undefined,
      expect.objectContaining({ status: "failed" }));
    expect(execute).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
  });
});

it("Feishu preserves the same Web Agent tool allowlist, including document tools", async () => {
  const { fake } = fakeService({ script: [[
    { type: "tool_call", toolCall: { id: "doc", name: "generate_document", arguments: { content: "report" } } },
    { type: "tool_call", toolCall: { id: "blocked", name: "execute_command", arguments: { command: "whoami" } } },
    { type: "done", usage: { promptTokens: 1, completionTokens: 1 } },
  ], [{ type: "text", content: "done" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]] });
  const doc = vi.fn(async () => ({ content: "下载链接：https://example.org/report.docx" }));
  const host = vi.fn(async () => ({ content: "host" }));
  fake.toolRegistry.register({ name: "generate_document", description: "document", parameters: {}, execute: doc });
  fake.toolRegistry.register({ name: "execute_command", description: "host", parameters: {}, execute: host });
  const definition = fake.agentRegistry.get("general")!;
  vi.spyOn(fake.agentRegistry, "get").mockReturnValue({ ...definition, toolNames: ["fetchy", "generate_document", "execute_command"] });
  const advertised = vi.spyOn(fake.toolRegistry, "toLLMTools");
  await drain(fake.streamAgentResponse("c1", "generate a report", "general", "u1", [], undefined, { channel: "feishu" }));
  expect(advertised).toHaveBeenCalledWith(["fetchy", "generate_document"]);
  expect(doc).toHaveBeenCalledTimes(1);
  expect(host).not.toHaveBeenCalled();
});

describe("Feishu model selection", () => {
  const script: ChatChunk[][] = [[{ type: "text", content: "hello" }, { type: "done", usage: { promptTokens: 2, completionTokens: 1 } }]];
  it("uses and persists the web catalog default with the bound user's credential", async () => {
    const { fake, usageMeter } = fakeService({ script, apiKey: "owner-key", catalogModels: ["deepseek-v4.1-flash", "other-model"] });
    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { channel: "feishu" }));
    expect(fake.getUserModelCatalog).toHaveBeenCalledWith("u1", "owner-key");
    expect(fake.providerFactory.llm).toHaveBeenCalledWith("deepseek-v4.1-flash", "owner-key");
    expect(fake.db.setConversationModel).toHaveBeenCalledWith("c1", "deepseek-v4.1-flash");
    expect(usageMeter.record).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", modelId: "deepseek-v4.1-flash" }));
  });
  it("preserves the conversation's existing model", async () => {
    const { fake } = fakeService({ script, apiKey: "owner-key", conversationModel: "chosen-model", catalogModels: ["other-model"] });
    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { channel: "feishu" }));
    expect(fake.getUserModelCatalog).not.toHaveBeenCalled();
    expect(fake.providerFactory.llm).toHaveBeenCalledWith("chosen-model", "owner-key");
    expect(fake.db.setConversationModel).not.toHaveBeenCalled();
  });
  it("does not fall back to the server model when the owner has no available models", async () => {
    const { fake } = fakeService({ script, apiKey: "owner-key", catalogModels: [] });
    await expect(drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { channel: "feishu" }))).rejects.toThrow("暂无可用的文字模型");
    expect(fake.providerFactory.llm).not.toHaveBeenCalled();
    expect(fake.db.setConversationModel).not.toHaveBeenCalled();
  });
});

describe("streamAgentResponse tool-result persistence", () => {
  it("extracts the same attachment once per request while keeping separate attachment roles", async () => {
    const { fake, repo } = fakeService({ script: [] });
    const att: AttachmentRef = { assetId: "a", url: "a.txt", kind: "doc", mime: "text/plain", filename: "a.txt", size: 5 };
    const get = vi.fn(async () => Buffer.from("hello"));
    Object.assign(fake, { uploadStorage: { get } });
    const loadHistory: MessageRepository["loadHistory"] = async (_id, _source, materialize) => {
      const parts = await materialize!([att, { ...att }, { ...att, slot: "contract_new" }]);
      expect(parts[2].text).toContain("New contract");
      return [{ role: "user", content: parts }];
    };
    Object.assign(repo, { loadHistory });
    for (const turn of [1, 2]) {
      await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [att]));
      expect(get).toHaveBeenCalledTimes(turn * 2);
    }
  });

  it("persists timeout as a timeout with visible error content", async () => {
    const { fake, repo } = fakeService({ script: [] });
    (fake as any).agentConfig = { maxRunTimeMs: 10 };
    (fake as any).modelRegistry.getProvider = () => ({ async *chat() { await new Promise(() => {}); } });
    const events = await drain(fake.streamAgentResponse("c1", "hi", "general", "u1"));
    expect(events.at(-1)).toMatchObject({ status: "timed_out" });
    expect((repo.saveFinalAssistant.mock.calls[0] as unknown[])[1]).toContain("timed out");
    expect((repo.saveFinalAssistant.mock.calls[0] as unknown[])[4]).toMatchObject({ status: "timed_out" });
  });

  it("persists every parallel tool result, paired by toolCallId (same-name tools)", async () => {
    const { fake, repo } = fakeService({ script: parallelSameNameScript() });

    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1"));

    // One assistant message carrying BOTH tool calls…
    expect(repo.saveAssistantWithToolCalls).toHaveBeenCalledTimes(1);
    const savedCalls = (repo.saveAssistantWithToolCalls.mock.calls[0] as unknown[])[2] as {
      id: string;
    }[];
    expect(savedCalls.map((tc) => tc.id)).toEqual(["a", "b"]);
    // …and BOTH results persisted, each under its own call id.
    expect(repo.saveToolResult).toHaveBeenCalledTimes(2);
    expect((repo.saveToolResult.mock.calls as unknown[][]).map((c) => [c[1], c[2]])).toEqual([
      ["a", "out-1"],
      ["b", "out-2"],
    ]);
  });
});

describe("streamAgentResponse usage metering", () => {
  it("extracts memory on the background model, not a Claude turn's", async () => {
    const { fake } = fakeService({
      script: [[{ type: "text", content: "done" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]],
    });
    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", undefined, undefined, { modelId: "claude-sonnet-5-5" }));
    await vi.waitFor(() => expect((fake as any).jobQueue.enqueue).toHaveBeenCalled());
    expect((fake as any).jobQueue.enqueue).toHaveBeenCalledWith(
      "memory.extract", { conversationId: "c1", modelId: "deepseek-v4.1-flash" }, "u1"
    );
  });

  it("compresses a Claude turn's history on the background model", async () => {
    const { fake } = fakeService({
      script: [[{ type: "text", content: "done" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]],
    });
    (fake as any).agentConfig = { context: { budget: { total: 100_000 } } };
    Object.assign(fake["messageRepo"], { loadHistory: async () => [{ role: "user", content: "文".repeat(110000) }] });
    Object.assign(fake, { resolveUtilityCompressor: vi.fn(async () => ({
      usedModelId: "utility", llm: scriptedLLM([[{ type: "text", content: "note" }, { type: "done" }]]),
    })) });
    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", undefined, undefined, { modelId: "claude-sonnet-5-5" }));
    expect((fake as any).resolveUtilityCompressor).toHaveBeenCalledWith("u1", "general");
    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", undefined, undefined, { modelId: "kimi-k3.1-pro" }));
    expect((fake as any).resolveUtilityCompressor).toHaveBeenCalledTimes(1);
  });

  it("records usage under the turn's resolved model, not the agent default", async () => {
    const { fake, usageMeter } = fakeService({
      script: parallelSameNameScript(),
      conversationModel: "m-conv",
    });

    await drain(
      fake.streamAgentResponse("c1", "hi", "general", "u1", undefined, undefined, {
        modelId: "m-explicit",
      })
    );

    expect(usageMeter.record).toHaveBeenCalledTimes(2);
    expect((usageMeter.record.mock.calls[0] as unknown[])[0]).toMatchObject({
      userId: "u1",
      modelId: "m-explicit",
      usage: { inputCount: 7, outputCount: 3 },
    });
  });

  it("falls back to the conversation's stored model when no explicit pick", async () => {
    const { fake, usageMeter } = fakeService({
      script: parallelSameNameScript(),
      conversationModel: "m-conv",
    });

    await drain(fake.streamAgentResponse("c1", "hi", "general", "u1"));

    expect((usageMeter.record.mock.calls[0] as unknown[])[0]).toMatchObject({ modelId: "m-conv" });
  });
});

it("records known usage even when final message persistence fails", async () => {
  const { fake, repo, usageMeter } = fakeService({ script: [[
    { type: "text", content: "finished" },
    { type: "done", usage: { promptTokens: 12, completionTokens: 5 } },
  ]] });
  repo.saveFinalAssistant.mockRejectedValueOnce(new Error("save failed"));
  await expect(drain(fake.streamAgentResponse("c1", "hi", "general", "u1"))).rejects.toThrow("save failed");
  expect(usageMeter.record).toHaveBeenCalledWith(expect.objectContaining({ usage: { inputCount: 12, outputCount: 5 } }));
});


it("includes response language policy even with an overridden agent prompt", async () => {
  const { fake, calls } = fakeService({ script: [[{ type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]] });
  await drain(fake.streamAgentResponse("c1", "Tolong bantu saya membuat presentasi", "general", "u1"));
  const system = calls[0].filter((message) => message.role === "system").map((message) => message.content).join("\n");
  expect(system).toContain("sys");
  expect(system).toContain("match the latest substantive user request");
  expect(system).toContain("Do not choose Chinese just because tool results");
  expect(calls[0].some((message) => message.role === "user" && String(message.content).includes("Tolong bantu saya"))).toBe(true);
});


describe("desktop local tools are request scoped", () => {
  const script = (): ChatChunk[][] => [[
    { type: "tool_call", toolCall: { id: "local-1", name: "desktop_read_file", arguments: { path: "demo.txt" } } },
    { type: "done", usage: { promptTokens: 1, completionTokens: 1 } },
  ], [{ type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]];
  it("persists local results without adding a tool to the shared registry", async () => {
    const { fake, repo } = fakeService({ script: script() });
    const execute = vi.fn(async () => ({ content: "from desktop" }));
    await drain(fake.streamAgentResponse("c1", "read", "general", "u1", undefined, undefined, {
      desktopTools: [{ name: "desktop_read_file", description: "Local read", parameters: { type: "object" }, effect: "read", execute }],
    }));
    expect(execute).toHaveBeenCalledOnce();
    expect(fake.toolRegistry.get("desktop_read_file")).toBeUndefined();
    expect(repo.saveToolResult).toHaveBeenCalledWith("c1", "local-1", "from desktop", false, undefined);
  });
  it("blocks hallucinated local calls from a web turn even if an extension registered one", async () => {
    const { fake } = fakeService({ script: script() });
    const execute = vi.fn(async () => ({ content: "must not run" }));
    fake.toolRegistry.register({ name: "desktop_read_file", description: "accidental extension", parameters: {}, execute });
    await drain(fake.streamAgentResponse("c1", "read", "general", "u1"));
    expect(execute).not.toHaveBeenCalled();
  });
});


it.each(["feishu", "web", "contract"])("researches then sends through Feishu in a %s conversation", async channel => {
  const { fake, repo, calls } = fakeService({ script: [
    [{ type: "tool_call", toolCall: { id: "search", name: "web_search", arguments: { query: "招商银行昨日收盘价" } } },
      { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
    [{ type: "tool_call", toolCall: { id: "send", name: "feishu_send_message", arguments: { recipient: "self", text: "查询结果，含交易日期及来源" } } },
      { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
    [{ type: "text", content: "已发送到你的飞书。" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
  ] });
  const search = vi.fn(async () => ({ content: "查询结果，含交易日期及来源" }));
  fake.toolRegistry.register({ name: "web_search", description: "search", parameters: { type: "object" }, effect: "read", execute: search });
  const definition = fake.agentRegistry.get("general")!;
  vi.spyOn(fake.agentRegistry, "get").mockReturnValue({ ...definition, id: channel === "contract" ? "contract" : "general", toolNames: channel === "contract" ? [] : ["web_search"] });
  const send = vi.fn(async () => {
    expect(search).toHaveBeenCalledTimes(1);
    return { messageId: "om_delivered", identity: "bot" as const };
  });
  fake.feishuService = { send } as unknown as FeishuService;
  const events = await drain(fake.streamAgentResponse("c1", "获取昨天招商银行的收盘价发给我自己", channel === "contract" ? "contract" : "general", "u1", [], undefined,
    channel === "feishu" ? { channel: "feishu", feishuTurn: { userMessageId: "input", resultMessageId: "output", revision: "bound-version" } } : undefined));
  expect(send).toHaveBeenCalledWith("u1", expect.objectContaining({ recipient: "self", text: "查询结果，含交易日期及来源", requestId: expect.any(String) }),
    channel === "feishu" ? "bound-version" : undefined, expect.any(AbortSignal));
  expect(events.at(-1)).toMatchObject({ type: "done", status: "completed" });
  expect(repo.saveToolResult).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(calls)).toContain("om_delivered");
  expect(fake.toolRegistry.get("feishu_send_message")).toBeUndefined();
});

describe("streamAgentResponse with a turn that adapts its tools", () => {
  const AGENT = "turn_test_agent";

  function turnService(script: ChatChunk[][]) {
    const { fake, calls } = fakeService({ script, apiKey: "sk-1" });
    const search = vi.fn(async () => ({ content: "shared search" }));
    fake.toolRegistry.register({ name: "web_search", description: "search", parameters: { type: "object" }, effect: "read", execute: search });
    const definition = fake.agentRegistry.get("general")!;
    vi.spyOn(fake.agentRegistry, "get").mockReturnValue({ ...definition, id: AGENT, toolNames: [] });
    fake.feishuService = {} as FeishuService;
    return { fake, calls, search };
  }

  it("replaces a shared tool for this turn only, and adds its own", async () => {
    const { fake, search } = turnService([
      [{ type: "tool_call", toolCall: { id: "a", name: "web_search", arguments: {} } }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
      [{ type: "tool_call", toolCall: { id: "b", name: "wrap_up", arguments: {} } }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
      [{ type: "text", content: "done" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
    ]);
    const wrapUp: Tool = { name: "wrap_up", description: "", parameters: { type: "object" }, execute: async () => ({ content: "wrapped" }) };
    registerAgentExtension({
      agentId: AGENT, ownerKeyOnly: false,
      beginTurn: async () => ({
        allowedToolNames: ["web_search", "wrap_up"], dynamicParts: [],
        toolOverrides: (original) => [wrapUp, {
          ...original("web_search")!,
          execute: async (input, context) => ({ content: `counted ${(await original("web_search")!.execute(input, context)).content}` }),
        }],
      }),
    });
    const events = await drain(fake.streamAgentResponse("c1", "hi", AGENT, "u1"));
    const results = (events as Array<{ type: string; output?: string }>).filter((event) => event.type === "tool_result");
    expect(results.map((event) => event.output)).toEqual(["counted shared search", "wrapped"]);
    expect(search).toHaveBeenCalledOnce();
    expect(fake.toolRegistry.get("wrap_up")).toBeUndefined();
    expect(fake.toolRegistry.get("web_search")!.execute).toBe(search);
  });

  it("keeps blocked tools and their prompt out, even with a channel connected", async () => {
    const { fake, calls } = turnService([[
      { type: "tool_call", toolCall: { id: "a", name: "feishu_send_message", arguments: { recipient: "self", text: "x" } } },
      { type: "done", usage: { promptTokens: 1, completionTokens: 1 } },
    ], [{ type: "text", content: "done" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }]]);
    registerAgentExtension({
      agentId: AGENT, ownerKeyOnly: false,
      beginTurn: async () => ({ allowedToolNames: ["web_search"], dynamicParts: [], blockedToolNames: ["feishu_contacts", "feishu_send_message"] }),
    });
    const events = await drain(fake.streamAgentResponse("c1", "hi", AGENT, "u1"));
    expect((events as Array<{ type: string }>).find((event) => event.type === "tool_result"))
      .toMatchObject({ output: "Tool not permitted: feishu_send_message", isError: true });
    expect(JSON.stringify(calls[0])).not.toContain("Feishu");
  });

  it("gives the hook what the run has spent, and stops when told to", async () => {
    const { fake } = turnService([
      [{ type: "tool_call", toolCall: { id: "a", name: "web_search", arguments: {} } }, { type: "done", usage: { promptTokens: 7, completionTokens: 3 } }],
      [{ type: "text", content: "never" }, { type: "done", usage: { promptTokens: 1, completionTokens: 1 } }],
    ]);
    registerAgentExtension({ agentId: AGENT, ownerKeyOnly: false, beginTurn: async () => ({ allowedToolNames: ["web_search"], dynamicParts: [] }) });
    const seen: Array<{ tokens: number; cost: number }> = [];
    const events = await drain(fake.streamAgentResponse("c1", "hi", AGENT, "u1", [], undefined, {
      beforeIteration: async (usage) => { seen.push(usage); return { stop: seen.length === 2 }; },
    }));
    expect(seen).toEqual([{ tokens: 0, cost: 0 }, { tokens: 10, cost: 0.01 }]);
    expect(events.at(-1)).toMatchObject({ type: "done", status: "budget_exhausted" });
  });
});

it("uses the saved provider on continuation and regeneration, and persists explicit same-name switches", async () => {
  const script: ChatChunk[][] = [[{ type: "text", content: "answer" }, { type: "done" }]];
  const { fake, repo } = fakeService({ script, conversationModel: "shared" });
  const resolve = vi.fn(async ({ providerId }: { providerId: string }) => ({
    target: { modelId: "shared", providerId }, llm: scriptedLLM(script),
  }));
  const trace = vi.fn(fake["traceRecorderFactory"]);
  const retire = vi.fn();
  Object.assign(fake, { modelSettings: { resolveLlmProvider: resolve }, traceRecorderFactory: trace });
  Object.assign(fake.db, {
    getConversation: async () => ({ model: "shared", provider: "second" }),
    regenerationSource: async () => ({ content: "question" }), retireRegeneratedTurn: retire,
  });
  const run = (opts: Parameters<AgentService["streamAgentResponse"]>[6]) =>
    drain(fake.streamAgentResponse("c1", "question", "general", "u1", [], undefined, opts));
  await run({});
  await run({ runId: "r2", regenerateFrom: "original" });
  expect(repo.loadHistory).toHaveBeenLastCalledWith("c1", "original", expect.any(Function));
  expect(retire).toHaveBeenCalledWith("c1", "r2", "original");
  expect(repo.saveUserMessage).toHaveBeenCalledTimes(1);
  expect(fake.db.setConversationModel).not.toHaveBeenCalled();
  await run({ modelId: "shared", providerId: "first" });
  expect(fake.db.setConversationModel).toHaveBeenCalledWith("c1", "shared", "first");
  expect(resolve.mock.calls.map(([opts]) => opts.providerId)).toEqual(["second", "second", "first"]);
  expect(trace.mock.calls.map(args => args[1])).toEqual(["second", "second", "first"]);
});

it("rejects stale regeneration before saving and preserves the old answer on failed replacement", async () => {
  const { fake, repo } = fakeService({ script: [[{ type: "done" }]] });
  const retire = vi.fn();
  Object.assign(fake.db, { regenerationSource: async () => ({ content: "question" }), retireRegeneratedTurn: retire });
  const run = (q: string) => drain(fake.streamAgentResponse("c1", q, "general", "u1", [], undefined, { regenerateFrom: "old" }));
  await expect(run("changed")).rejects.toThrow();
  expect(repo.saveUserMessage).not.toHaveBeenCalled();
  expect((await run("question")).at(-1)).toMatchObject({ status: "empty_response" });
  expect(repo.saveUserMessage).not.toHaveBeenCalled();
  expect(retire).not.toHaveBeenCalled();
});

it("charges separate providers once and keeps done, trace and run totals identical during compression", async () => {
  const { fake, repo, usageMeter, recorder } = fakeService({ script: [] });
  const runs = { begin: vi.fn(), finish: vi.fn(), journal: vi.fn(), recoveryContext: vi.fn() };
  const llm = scriptedLLM([[{ type: "text", content: "answer" }, { type: "done", usage: { promptTokens: 100, completionTokens: 5 } }]]);
  const compressor = scriptedLLM([[{ type: "text", content: "note" }, { type: "done", usage: { promptTokens: 50, completionTokens: 5 } }]]);
  Object.assign(fake, {
    runRepository: runs, agentConfig: { context: { budget: { total: 10_000 } } },
    modelSettings: {
      hasUtilityBinding: async () => true,
      resolveLlmProvider: async () => ({ target: { modelId: "shared", providerId: "chat" }, llm }),
    },
    resolveUtilityCompressor: async () => ({ usedModelId: "utility", providerId: "summary", llm: compressor }),
  });
  Object.assign(repo, { forRun: () => repo,
    loadHistory: async () => [{ role: "user", content: "文".repeat(11000) }, { role: "assistant", content: "ok" }],
  });
  const events = await drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { runId: "run" }));
  expect(events.at(-1)).toMatchObject({ type: "done", totalTokens: 160, llmAttempts: 2 });
  expect(usageMeter.record).toHaveBeenCalledTimes(2);
  expect(usageMeter.record).toHaveBeenNthCalledWith(1, expect.objectContaining({ modelId: "utility", idempotencyKey: "agent:run:1" }));
  expect(usageMeter.record).toHaveBeenNthCalledWith(2, expect.objectContaining({ modelId: "shared", idempotencyKey: "agent:run:2" }));
  expect(recorder.finish).toHaveBeenCalledWith(expect.objectContaining({ totalTokens: 160 }));
  const attempts = [
    expect.objectContaining({ attempt: 1, purpose: "compression", providerId: "summary", modelId: "utility" }),
    expect.objectContaining({ attempt: 2, purpose: "reasoning", providerId: "chat", modelId: "shared" }),
  ];
  expect(recorder.traceObject.metadata).toMatchObject({ attempts, totalCost: 0.02 });
  expect(runs.finish).toHaveBeenCalledWith("run", "completed", expect.objectContaining({ totalTokens: 160, totalCost: 0.02, attempts }));
});

it("persists a safe preparation failure after the user message without logging provider details in chat", async () => {
  const { fake, repo } = fakeService({ script: [] });
  Object.assign(fake, { modelSettings: { resolveLlmProvider: async () => { throw new Error("internal detail"); } } });
  const onUserMessageSaved = vi.fn();
  await expect(drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { runId: "r", onUserMessageSaved }))).rejects.toThrow();
  expect(onUserMessageSaved).toHaveBeenCalledWith("um1");
  expect(repo.saveFinalAssistant).toHaveBeenCalledWith("c1", expect.stringContaining("Could not prepare"), [], undefined, { runId: "r", status: "failed" });
  expect(JSON.stringify(repo.saveFinalAssistant.mock.calls)).not.toContain("internal detail");
});

it("stops preparation when the recovery read hangs beyond the run deadline", async () => {
  const { fake, repo, calls } = fakeService({ script: [] });
  const runs = { begin: vi.fn(), finish: vi.fn(), journal: vi.fn(), recoveryContext: () => new Promise(() => {}) };
  Object.assign(repo, { forRun: () => repo });
  Object.assign(fake, { runRepository: runs, agentConfig: { maxRunTimeMs: 30 } });
  await expect(drain(fake.streamAgentResponse("c1", "hi", "general", "u1", [], undefined, { runId: "r" }))).rejects.toThrow(/timed out/);
  expect(calls).toHaveLength(0);
  expect(runs.finish).toHaveBeenCalledWith("r", "timed_out", expect.anything());
});

it.each([false, true])("does not depend on a working utility binding to answer a chat, long history=%s", async long => {
  const { fake, repo } = fakeService({ script: [] });
  const lookup = vi.fn(async () => { throw new Error("unavailable"); });
  const calls: Message[][] = [];
  const llm = scriptedLLM([[{ type: "text", content: "answer" }, { type: "done" }]], calls);
  Object.assign(fake, {
    agentConfig: { context: { budget: { total: 8000 } } },
    modelSettings: { hasUtilityBinding: lookup, resolveLlmProvider: async () => ({ target: { modelId: "chat" }, llm }) },
  });
  Object.assign(repo, { loadHistory: async () => long ? [{ role: "user", content: "文".repeat(10000) }] : [] });
  const events = await drain(fake.streamAgentResponse("c1", "hi", "general", "u1"));
  expect(events.at(-1)).toMatchObject({ status: "completed", llmAttempts: 1 });
  expect(lookup).toHaveBeenCalledTimes(long ? 1 : 0);
  expect(calls).toHaveLength(1);
});

it.each([false, true])("settles cancelled Gemini usage once, including a delayed transport close (beyond grace=%s)", async late => {
  const { fake, repo, usageMeter, recorder } = fakeService({ script: [] });
  const runs = { begin: vi.fn(), finish: vi.fn(), journal: vi.fn(), recoveryContext: vi.fn(), reconcileUsage: vi.fn() };
  const controller = new AbortController();
  let close!: () => void;
  const llm = new GeminiProvider({
    model: "gemini-test", apiKey: "test", retryPolicy: "none",
    fetch: async () => new Response(new ReadableStream({
      start(stream) {
        const frame = { candidates: [{ content: { parts: [{ text: "hello" }] } }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4 } };
        stream.enqueue(new TextEncoder().encode("data: " + JSON.stringify(frame) + "\n\n"));
        close = () => stream.error(new Error("cancelled"));
      },
    })),
  });
  Object.assign(fake, { runRepository: runs, modelSettings: { resolveLlmProvider: async () => ({ target: { modelId: "gemini-test" }, llm }) } });
  Object.assign(repo, { forRun: () => repo });
  Object.assign(recorder.traceObject, { id: "trace" });
  const events = [];
  for await (const e of fake.streamAgentResponse("c1", "hello", "general", "u1", [], controller.signal, { runId: "run" })) {
    events.push(e);
    if (e.type === "text") setTimeout(() => {
      controller.abort();
      if (!late) setTimeout(close, 25);
    }, 0);
  }
  const initial = late ? 0 : 15;
  expect(events.at(-1)).toMatchObject({ status: "cancelled", totalTokens: initial });
  expect(recorder.finish).toHaveBeenCalledWith(expect.objectContaining({ totalTokens: initial }));
  expect(runs.finish).toHaveBeenCalledWith("run", "cancelled", expect.objectContaining({ totalTokens: initial }));
  if (late) {
    close();
    await vi.waitFor(() => expect(runs.reconcileUsage).toHaveBeenCalledWith("run", "c1", "u1", "trace",
      expect.objectContaining({ totalTokens: 15, totalCost: 0.01 })));
  } else {
    expect(runs.reconcileUsage).not.toHaveBeenCalled();
  }
  expect(usageMeter.record).toHaveBeenCalledOnce();
  expect(usageMeter.record).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "agent:run:1", usage: { inputCount: 11, outputCount: 4 } }));
});
