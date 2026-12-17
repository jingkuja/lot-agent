import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SkillLoader, ToolRegistry, type ChatChunk, type Message, type ToolCall } from "@lot-agent/core";
import { DB } from "../db/database.js";
import { agentRunState } from "../db/migrations/0034-agent-run-state.js";
import { chatSubmissionKey } from "../db/migrations/0119-chat-submission-key.js";
import { loadRepoEnv } from "../env-file.js";
import { createMediaGenerationTools } from "../tools/generate-media.js";
import { AgentService } from "./agent-service.js";
import { MessageRepository } from "./message-repository.js";
import { RunRepository } from "./run-repository.js";

const image = (outputIndex = 1, prompt = "kitten"): ToolCall => ({
  id: randomUUID(), name: "generate_image", arguments: { prompt, outputIndex },
});
const video = (): ToolCall => ({ id: randomUUID(), name: "generate_video", arguments: { prompt: "dancing cat" } });

describe.skipIf(process.env.REACT_PG_TEST !== "1")("chat turn persistence and media permissions on PostgreSQL", () => {
  const schema = `chat_media_test_${randomUUID().replaceAll("-", "")}`;
  let pool: pg.Pool;
  let db: DB;
  let created = false;

  beforeAll(async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, VITEST: undefined };
    loadRepoEnv({ env });
    const host = env.PG_HOST ?? "localhost";
    if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error("Integration test requires a local PostgreSQL host");
    pool = new pg.Pool({
      host, port: Number(env.PG_PORT) || 5432, user: env.PG_USER ?? "postgres", password: env.PG_PASSWORD,
      database: env.PG_DATABASE ?? "lot", options: `-c search_path=${schema}`, connectionTimeoutMillis: 3000,
    });
    await pool.query(`CREATE SCHEMA ${schema}`);
    created = true;
    await pool.query(`
      CREATE TABLE conversations(id UUID PRIMARY KEY,user_id TEXT,active_run_id UUID,run_started_at TIMESTAMPTZ,
        next_seq BIGINT DEFAULT 0,metadata JSONB DEFAULT '{}',agent_id TEXT DEFAULT 'general',model TEXT,provider TEXT);
      CREATE TABLE messages(id UUID PRIMARY KEY,conversation_id UUID,role TEXT,content TEXT,tool_call_id TEXT,
        token_count INTEGER,model TEXT,latency_ms INTEGER,metadata JSONB,status TEXT,seq BIGINT,created_at TIMESTAMPTZ DEFAULT now(),
        UNIQUE(conversation_id,seq));
      CREATE TABLE message_tool_calls(message_id UUID,tool_call_id TEXT,tool_name TEXT,tool_input JSONB,created_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE tasks(id UUID PRIMARY KEY,type TEXT,user_id TEXT,input JSONB,status TEXT DEFAULT 'pending',
        vendor_task_id TEXT,updated_at TIMESTAMPTZ DEFAULT now());
    `);
    await agentRunState.up(pool);
    await chatSubmissionKey.up(pool);
    db = Object.assign(Object.create(DB.prototype), { pool });
  });

  afterAll(async () => {
    if (created) await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool?.end();
  });

  async function conversation() {
    const cid = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,model,provider) VALUES ($1,'owner','main','test')", [cid]);
    const published: string[] = [], inputs: Message[][] = [];
    type Round = ToolCall[] | Error | string;
    // Recreate the service between turns so a grant must survive in persistent conversation state.
    async function run(text: string, regenerateFrom: string | undefined, rounds: Round[], failSetup = false) {
      const llm = {
        async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
          inputs.push(messages.filter(m => m.role !== "system"));
          const round = rounds.shift();
          if (round instanceof Error) throw round;
          if (Array.isArray(round)) for (const toolCall of round) yield { type: "tool_call", toolCall };
          else yield { type: "text", content: round ?? "ok" };
          yield { type: "done", finishReason: Array.isArray(round) ? "tool_calls" : "stop" };
        },
      };
      const toolRegistry = new ToolRegistry();
      const service: AgentService = Object.assign(Object.create(AgentService.prototype), {
        agentConfig: {}, db, toolRegistry, messageRepo: new MessageRepository(db), runRepository: new RunRepository(pool),
        agentRegistry: { get: () => ({ id: "general", toolNames: ["generate_image", "generate_video"], systemPrompt: "sys" }) },
        skillLoader: new SkillLoader(), pgAdapter: { list: async () => [] }, modelRegistry: { getConfig: () => undefined },
        jobQueue: { enqueue: async () => {} }, generationSupportsProgress: { image: false, video: false },
        modelSettings: {
          resolveLlmProvider: async () => {
            if (failSetup) throw new Error("setup failed");
            return { target: { modelId: "main", providerId: "test" }, llm };
          },
          resolveModel: async (type: string) => ({ modelId: type === "image" ? "gpt-image-1.5" : "doubao-seedance-2-0", providerId: "test" }),
        },
        traceRecorderFactory: () => ({ start() {}, startToolSpan() {}, endToolSpan() {}, traceObject: { metadata: {} }, async finish() {} }),
      });
      for (const tool of createMediaGenerationTools(service, async id => { published.push(id); })) toolRegistry.register(tool);
      const events = [];
      for await (const event of service.streamAgentResponse(cid, text, "general", "owner", [], undefined, { regenerateFrom })) events.push(event);
      return events.at(-1);
    }
    const send = (text: string, ...rounds: Round[]) => run(text, undefined, rounds);
    async function expectSubmissions(count: number, mediaType: "image" | "video" = "image") {
      const tasks = await pool.query("SELECT id,type FROM tasks WHERE input->>'conversationId'=$1", [cid]);
      const cards = (await db.getMessages(cid)).filter(m => m.metadata?.chatGeneration);
      expect(published).toHaveLength(count);
      expect(new Set(published).size).toBe(count);
      expect(tasks.rows.map(r => r.id).sort()).toEqual([...published].sort());
      expect(tasks.rows.map(r => r.type)).toEqual(Array(count).fill(`${mediaType}.generate`));
      expect(cards.map(c => c.metadata?.taskId)).toEqual(published);
    }
    return { cid, send, run, inputs, expectSubmissions, published };
  }

  it("keeps the original question and answer on preparation or model failure, then atomically replaces just the answer", async () => {
    const { cid, send, run, inputs } = await conversation();
    await send("question", "original");
    const [source, original] = await db.getMessages(cid);
    await expect(run("question", source.id, [], true)).rejects.toThrow("Could not prepare");
    expect(await run("question", source.id, [new Error("interrupted")])).toMatchObject({ status: "failed" });
    const rows = await db.getMessages(cid);
    expect(rows.filter(m => m.role === "user")).toEqual([source]);
    expect(rows[1]).toEqual(original);
    const prior = await new MessageRepository(db).loadHistory(cid, "next-turn");
    expect(prior.map(m => m.content)).toEqual(["question", "original"]);
    for (const answer of ["replacement", "second replacement"]) {
      expect(await run("question", source.id, [answer])).toMatchObject({ status: "completed" });
      expect(inputs.at(-1)?.map(m => m.content)).toEqual(["question"]);
      expect(await db.getMessages(cid)).toEqual([source, expect.objectContaining({ role: "assistant", content: answer })]);
      expect((await new MessageRepository(db).loadHistory(cid, "next-turn")).map(m => m.content)).toEqual(["question", answer]);
    }
  });

  it("does not replay paid writes if a replacement fails after submission", async () => {
    const { cid, send, run, expectSubmissions } = await conversation();
    const question = "生成一张小猫海报";
    await send(question, "original");
    const [source] = await db.getMessages(cid);
    expect(await run(question, source.id, [[image()], new Error("interrupted")])).toMatchObject({ status: "failed" });
    await expect(run(question, source.id, [[image()]])).rejects.toThrow("原消息已变更");
    await expectSubmissions(1);
  });

  it("limits a one-poster request despite scene counts, invented indexes and rewritten prompts", async () => {
    const { send, expectSubmissions } = await conversation();
    await send("生成一张海报，画面里放两张照片", [image(), image(2), image(2)], [image(1, "kitten.")]);
    await expectSubmissions(1);
    await send("生成一张小猫海报", [image(), image(1, "kitten.")]);
    await expectSubmissions(2);
  });

  it.each(["image", "video"])("keeps standalone %s receipts when the legacy regenerate endpoint is used", async mediaType => {
    const { cid } = await conversation();
    const source = randomUUID(), card = randomUUID();
    await db.addMessage(source, cid, "user", "paid request");
    await db.addMessage(card, cid, "assistant", "", { metadata: { kind: "generation", mediaType, requestId: randomUUID() } });
    expect(await db.deleteMessagesFromAndAfter(cid, source)).toBe("paid_generation");
    expect((await db.getMessages(cid)).map(m => m.id)).toEqual([source, card]);
  });

  it("honors a reduced quantity, and does not reopen paid slots after an out-of-order partial delivery", async () => {
    const { cid, send, expectSubmissions } = await conversation();
    const request = "生成十张猫咪海报，等我确认后再生成";
    await send(request);
    await send("改成一张，只做一张", [image()]);
    await expectSubmissions(0);
    await send("确认生成", [image(2), image(), image(10)]);
    await expectSubmissions(1);
    expect((await db.getConversation(cid))?.metadata?.mediaHold).toBeUndefined();

    await send(request);
    await send("确认生成", [image(8), image(8)]);
    await expectSubmissions(2);
    expect((await db.getConversation(cid))?.metadata?.mediaHold).toMatchObject({ acceptedCount: 1 });
    await send("改成一张，只做一张");
    await send("确认生成", [image(), image(8), image(9)]);
    await expectSubmissions(2);
  });

  it.each([
    "Make a video of a cat once I give the green light.",
    "生成一个小猫跳舞视频，先别做，等我说开始",
  ])("prevents shortcut and model submission until the right media type is confirmed: %s", async text => {
    const { send, expectSubmissions } = await conversation();
    await send(text, [video()]);
    await send("把猫改成黑色", [video()]);
    await send("确认生成图片", [image(), video()]);
    await expectSubmissions(0);
    await send("确认生成视频", [image(), video()]);
    await expectSubmissions(1, "video");
    await send("确认生成视频", [video()]);
    await expectSubmissions(1, "video");
  });

  it("revokes a cancelled request and allows an independent, unconditional video command", async () => {
    const { send, expectSubmissions } = await conversation();
    await send("生成一段猫咪跳舞的视频，等我确认后再生成", [video()]);
    await send("取消", [video()]);
    await send("确认生成", [video()]);
    await expectSubmissions(0);
    expect(await send("请生成一个8秒的小胖跳舞视频，1080P，9:16")).toMatchObject({ type: "done", status: "completed", llmAttempts: 0 });
    await expectSubmissions(1, "video");
  });

  it("never promotes a blocked edit to a new paid request on regeneration", async () => {
    const { cid, send, run, expectSubmissions } = await conversation();
    await send("生成一张猫咪海报，等我确认后再生成");
    const edit = "生成一段小猫跳舞的视频";
    await send(edit, [video()]);
    const user = (await db.getMessages(cid)).find(m => m.role === "user" && m.content === edit)!;
    expect(user.metadata?.mediaGrant).toBeUndefined();
    expect((await db.getConversation(cid))?.metadata?.mediaHold).toBeUndefined();
    await run(edit, user.id, [[video()]]);
    await send("确认生成", [image(), video()]);
    await expectSubmissions(0);
  });

  it("allows just one worker to claim a running chat video for vendor submission", async () => {
    const { send, expectSubmissions, published } = await conversation();
    await send("生成一段猫咪跳舞的视频");
    await expectSubmissions(1, "video");
    const [id] = published;
    const claim = () => db.claimChatVideoSubmission(id, "owner");
    expect(await claim()).toBe(false);
    await pool.query("UPDATE tasks SET status='running' WHERE id=$1", [id]);
    expect(await db.claimChatVideoSubmission(id, "other")).toBe(false);
    expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
    expect(await claim()).toBe(false);
  });

  it.each([0, 1])("resumes exactly two confirmed copies after interruption with %i accepted", async accepted => {
    const { cid, send, run, expectSubmissions } = await conversation();
    await send("生成两张相同的猫咪图片，等我确认后再生成", [image(), image(2)]);
    await expectSubmissions(0);
    await expect(run("确认生成", undefined, [], true)).rejects.toThrow("Could not prepare");
    expect((await db.getConversation(cid))?.metadata?.mediaHold).toMatchObject({ imageCount: 2 });
    const interruption = new Error("LLM unavailable");
    const failed = await send("确认生成", ...(accepted ? [[image()]] : []), interruption);
    expect(failed).toMatchObject({ type: "done", status: "failed" });
    await expectSubmissions(accepted);
    await send("确认生成", [image(1, "kitten."), image(2), image(2), image(3)]);
    await expectSubmissions(2);
    await send("确认生成", [image(1, "black kitten"), image(2)]);
    await expectSubmissions(2);
  });
});
