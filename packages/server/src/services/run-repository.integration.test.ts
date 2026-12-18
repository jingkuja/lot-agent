import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { RunRepository } from "./run-repository.js";
import { Agent, ToolRegistry } from "@lot-agent/core";
import { createMediaGenerationTools } from "../tools/generate-media.js";
import type { AgentService } from "./agent-service.js";
import { DB } from "../db/database.js";

describe("durable ReAct state on SQLite", () => {
  const conversationId = randomUUID();
  const firstRun = randomUUID();
  const sourceMessageId = randomUUID();
  let pool: DB["pool"];
  let repository: RunRepository;
  let db: DB;
  beforeAll(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    pool = db.pool;
    await pool.query(`INSERT INTO conversations(id,user_id,active_run_id,run_started_at) VALUES($1,'owner',$2,now())`, [conversationId, firstRun]);
    repository = new RunRepository(pool);
  });
  afterAll(async () => { await db?.close(); });

  it("recovers a crashed write, blocks replay, and isolates ownership", async () => {
    await repository.begin(firstRun, conversationId, "owner", sourceMessageId, "Create a product");
    const call = { id: "call-1", name: "create_product", arguments: { name: "Product", price: 12 } };
    const first = await repository.journal(firstRun, conversationId, "owner").start(call, 1, "write");
    // Process died after recording intent; a newer request reclaimed its lease.
    const nextRun = randomUUID();
    await pool.query(`UPDATE conversations SET active_run_id=$2 WHERE id=$1`, [conversationId, nextRun]);
    await repository.begin(nextRun, conversationId, "owner", randomUUID(), "Continue");
    const recovered = await repository.journal(nextRun, conversationId, "owner").start({ ...call, id: "call-2", arguments: { price: 12, name: "Product" } }, 1, "write");
    expect(recovered.operationId).toBe(first.operationId);
    expect(recovered.result?.errorKind).toBe("unknown_outcome");
    expect(await repository.list(conversationId, "someone-else")).toEqual([]);
    await expect(repository.journal(nextRun, conversationId, "someone-else").start(call, 1, "write")).rejects.toThrow(/lease/);
    await expect(repository.journal(firstRun, conversationId, "owner").start(call, 2, "write")).rejects.toThrow(/lease/);
    expect(await repository.recoveryContext(conversationId, "owner")).toContain(first.operationId);
    await repository.finish(nextRun, "unknown_outcome", { totalTokens: 10 });
    const runs = await repository.list(conversationId, "owner");
    expect(runs.find(r => r.id === nextRun).status).toBe("unknown_outcome");
    // Verification is owner-only and cannot race an active request.
    expect(await repository.resolve(conversationId, "owner", first.operationId, "failed")).toBe(false);
    await pool.query(`UPDATE conversations SET active_run_id=NULL WHERE id=$1`, [conversationId]);
    expect(await repository.resolve(conversationId, "someone-else", first.operationId, "failed")).toBe(false);
    expect(await repository.resolve(conversationId, "owner", first.operationId, "failed")).toBe(true);
    expect(await repository.resolve(conversationId, "owner", first.operationId, "failed")).toBe(false);
    const retryRun = randomUUID();
    await pool.query(`UPDATE conversations SET active_run_id=$2 WHERE id=$1`, [conversationId, retryRun]);
    await repository.begin(retryRun, conversationId, "owner", randomUUID(), "Retry the verified operation");
    const journal = repository.journal(retryRun, conversationId, "owner");
    const retry = await journal.start(call, 1, "write");
    expect(retry.operationId).not.toBe(first.operationId);
    expect(retry.result).toBeUndefined();
    await journal.finish(retry.operationId, { content: "created artifact-1" });
    expect((await journal.start(call, 1, "write")).result).toEqual({ content: "created artifact-1" });
    await repository.finish(retryRun, "completed", {});
  });

  it("bounds journal lock waits and rolls back without a late execution intent", async () => {
    const cid = randomUUID(), runId = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await repository.begin(runId, cid, "owner", randomUUID(), "locked");
    let release!: () => void;
    const untilReleased = new Promise<void>(resolve => { release = resolve; });
    const lock = pool.transaction(() => untilReleased);
    try {
      const journal = repository.journal(runId, cid, "owner", Date.now() + 80);
      await expect(journal.start({ id: "a", name: "write", arguments: {} }, 1, "write")).rejects.toThrow(/deadline/);
    } finally {
      release();
      await lock;
    }
    expect((await repository.list(cid, "owner"))[0].steps).toEqual([]);
  });

  it("rejects late message writes after lease ownership changes", async () => {
    await expect(db.addMessage(randomUUID(), conversationId, "assistant", "late", { runId: firstRun })).rejects.toThrow(/lease/);
    expect((await pool.query("SELECT * FROM messages WHERE content='late'")).rows).toHaveLength(0);
  });

  it("invalidates summaries atomically only when the deletion boundary belongs to the conversation", async () => {
    const messageId = randomUUID();
    await db.addMessage(messageId, conversationId, "user", "old");
    await pool.query(`UPDATE conversations SET metadata='{"contextSummary":{"count":2,"text":"old"},"keep":true}' WHERE id=$1`, [conversationId]);
    expect(await db.deleteMessagesFromAndAfter(conversationId, randomUUID())).toBe(false);
    expect((await db.getConversation(conversationId))?.metadata.contextSummary).toBeDefined();
    expect(await db.deleteMessagesFromAndAfter(conversationId, messageId)).toBe(true);
    expect((await db.getConversation(conversationId))?.metadata).toEqual({ keep: true });
  });

  it("retains the original answer until the exact replacement is ready under the same lease", async () => {
    const cid = randomUUID(), runId = randomUUID(), old = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await db.setConversationModel(cid, "m".repeat(160), "p".repeat(64));
    await db.addMessage(old, cid, "user", "question", { runId });
    await db.addMessage(randomUUID(), cid, "assistant", "original", { runId });
    expect(await db.regenerationSource(cid, runId, "someone", old)).toBeUndefined();
    expect(await db.regenerationSource(cid, randomUUID(), "owner", old)).toBeUndefined();
    expect(await db.regenerationSource(cid, runId, "owner", old)).toMatchObject({ content: "question" });
    await expect(db.retireRegeneratedTurn(cid, runId, old)).rejects.toThrow();
    expect((await db.getMessages(cid)).map(m => m.content)).toEqual(["question", "original"]);
    await db.addMessage(randomUUID(), cid, "assistant", "new", { runId, metadata: { replacementRunId: runId } });
    await expect(db.retireRegeneratedTurn(cid, randomUUID(), old)).rejects.toThrow();
    expect((await db.getMessages(cid)).map(m => m.content)).toEqual(["question", "original", "new"]);
    await db.retireRegeneratedTurn(cid, runId, old);
    expect((await db.getMessages(cid)).map(m => m.content)).toEqual(["question", "new"]);
    expect((await db.getMessages(cid))[0].id).toBe(old);
    await db.addMessage(randomUUID(), cid, "user", "other question", { runId });
    expect(await db.regenerationSource(cid, runId, "owner", old)).toBeUndefined();
    expect(await db.deleteMessagesFromAndAfter(cid, old)).toBe(false);
    await expect(db.retireRegeneratedTurn(cid, runId, old)).rejects.toThrow();
  });

  it("keeps the audit log without injecting deleted or interactive content into later turns", async () => {
    const cid = randomUUID(), runId = randomUUID(), source = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await db.addMessage(source, cid, "user", "request", { runId });
    await repository.begin(runId, cid, "owner", source, "request");
    const journal = repository.journal(runId, cid, "owner");
    for (const effect of ["interaction", "write"] as const) {
      const { operationId } = await journal.start({ id: effect, name: effect, arguments: {} }, 1, effect);
      await journal.finish(operationId, { content: effect + " result" });
    }
    await repository.finish(runId, "failed", {});
    expect(await db.regenerationSource(cid, runId, "owner", source)).toBeUndefined();
    const recovery = await repository.recoveryContext(cid, "owner");
    expect(recovery).toContain("write result");
    expect(recovery).not.toContain("interaction result");
    expect(await db.deleteMessagesFromAndAfter(cid, source)).toBe("write_operation");
    // Simulate a pre-upgrade deletion, preserving the audit log.
    await pool.query("DELETE FROM messages WHERE id=$1", [source]);
    expect(await repository.recoveryContext(cid, "owner")).toBeUndefined();
    expect(await repository.list(cid, "owner")).toHaveLength(1);
  });

  it("keeps unknown writes verifiable and blocks replay without exposing deleted or replaced source content", async () => {
    const cid = randomUUID(), runId = randomUUID(), source = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await db.addMessage(source, cid, "user", "old private request", { runId });
    await repository.begin(runId, cid, "owner", source, "old private request");
    const journal = repository.journal(runId, cid, "owner");
    const call = { id: "a", name: "write", arguments: { id: 1 } };
    const { operationId } = await journal.start(call, 1, "write");
    await journal.finish(operationId, { content: "old private result", isError: true, errorKind: "unknown_outcome" });
    await repository.finish(runId, "unknown_outcome", {});
    expect(await db.deleteMessagesFromAndAfter(cid, source)).toBe("write_operation");
    expect(await repository.recoveryContext(cid, "owner", source)).not.toContain("old private");
    await pool.query("DELETE FROM messages WHERE id=$1", [source]);
    const context = await repository.recoveryContext(cid, "owner");
    expect(context).toContain(operationId);
    expect(context).not.toContain("old private");
    expect(await repository.hasPendingOperations(cid, "owner")).toBe(true);
    expect(await repository.hasPendingOperations(cid, "other")).toBe(false);
    expect((await journal.start(call, 2, "write")).result?.errorKind).toBe("unknown_outcome");
    await db.releaseConversationRun(cid, runId);
    expect(await repository.resolve(cid, "owner", operationId, "succeeded")).toBe(true);
    const [run] = await repository.list(cid, "owner");
    expect(run.steps[0]).toMatchObject({
      input: { id: 1 },
      result: { verifiedBy: "owner", previousResult: { content: "old private result", errorKind: "unknown_outcome" } },
    });
    expect(await repository.hasPendingOperations(cid, "owner")).toBe(false);
    expect(await repository.recoveryContext(cid, "owner")).toBeUndefined();
  });

  it("reconciles only the matching cancelled run and trace without charging or accumulating the same usage twice", async () => {
    const cid = randomUUID(), runId = randomUUID(), traceId = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await repository.begin(runId, cid, "owner", randomUUID(), "old");
    await repository.finish(runId, "cancelled", { totalTokens: 0, iterations: 1 });
    await pool.query("INSERT INTO traces(id,conversation_id,metadata) VALUES($1,$2,$3)", [traceId, cid, JSON.stringify({ runId })]);
    const summary = { totalTokens: 15, cachedPromptTokens: 3, totalCost: 0.01, attempts: [
      { attempt: 1, purpose: "reasoning" as const, usage: { promptTokens: 11, completionTokens: 4 }, modelId: "m" },
    ] };
    await repository.reconcileUsage(runId, cid, "other", traceId, summary);
    expect((await repository.list(cid, "owner"))[0].state.totalTokens).toBe(0);
    for (let i = 0; i < 2; i++) await repository.reconcileUsage(runId, cid, "owner", traceId, summary);
    expect((await repository.list(cid, "owner"))[0]).toMatchObject({ status: "cancelled", state: { ...summary, iterations: 1 } });
    const { rows } = await pool.query("SELECT * FROM traces WHERE id=$1", [traceId]);
    expect(rows[0].total_tokens).toBe(15);
    expect(JSON.parse(rows[0].metadata)).toMatchObject({ runId, ...summary });
  });

  it("cancels a queued transaction without starting a step after the blocker exits", async () => {
    const cid = randomUUID(), runId = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await repository.begin(runId, cid, "owner", randomUUID(), "abort");
    const controller = new AbortController();
    let release!: () => void;
    const untilReleased = new Promise<void>(resolve => { release = resolve; });
    const lock = pool.transaction(() => untilReleased);
    try {
      const journal = repository.journal(runId, cid, "owner");
      const result = journal.start({ id: "late", name: "write", arguments: {} }, 1, "write", controller.signal);
      controller.abort(new Error("cancelled"));
      await expect(result).rejects.toThrow("cancelled");
    } finally {
      release();
      await lock;
    }
    expect((await pool.query("SELECT 1 FROM agent_steps WHERE tool_call_id='late'")).rowCount).toBe(0);
  });

  it("publishes identical paid calls once across call IDs, iterations and omitted defaults", async () => {
    const cid = randomUUID(), runId = randomUUID(), sourceMessageId = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [cid, runId]);
    await db.addMessage(sourceMessageId, cid, "user", "a cat", { runId });
    await repository.begin(runId, cid, "owner", sourceMessageId, "a cat");
    const service = {
      db: { getConversation: async () => ({ user_id: "owner", agent_id: "general" }), getUserApiKey: async () => null,
        createChatGeneration: db.createChatGeneration.bind(db) },
      getUserModelCatalog: async () => ({ image: [{ id: "gpt-image-1.5" }] }),
      generationConfig: { image: { modelId: "gpt-image-1.5" } }, generationSupportsProgress: { image: false },
    } as unknown as AgentService;
    const published: string[] = [];
    const toolRegistry = new ToolRegistry();
    for (const tool of createMediaGenerationTools(service, async id => { published.push(id); })) toolRegistry.register(tool);
    let iteration = 0;
    const llm = { async *chat() {
      iteration++;
      for (const id of ["first", "second"]) yield { type: "tool_call" as const, toolCall: {
        id: id + iteration, name: "generate_image", arguments: id === "first" ? { prompt: " cat " } : { prompt: "cat", ratio: "1:1", resolution: "1.5K" },
      } };
      yield { type: "done" as const, finishReason: "tool_calls" };
    } };
    const toolContext = { workingDirectory: ".", runId, sourceMessageId, userId: "owner", conversationId: cid,
      mediaGrant: { sourceMessageId, image: 1, video: 0 } };
    const events = [];
    for await (const e of new Agent().run("a cat", { llm, toolRegistry, toolContext, journal: repository.journal(runId, cid, "owner") })) events.push(e);
    expect(published).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ status: "stalled" });
    expect((await pool.query("SELECT id FROM tasks WHERE input->>'conversationId'=$1", [cid])).rows).toEqual([{ id: published[0] }]);
    expect((await db.getMessages(cid)).filter(m => m.metadata?.chatGeneration)).toHaveLength(1);
    const card = (await db.getMessages(cid)).find(m => m.metadata?.chatGeneration)!;
    await db.updateMessageGeneration(card.id, { status: "completed", metadata: {} }, { userId: "owner", conversationId: cid });
    const replay = await toolRegistry.execute("generate_image", { prompt: "cat" }, toolContext);
    expect(JSON.parse(replay.content)).toMatchObject({ taskId: published[0] });
    expect(published).toHaveLength(1);
    await toolRegistry.execute("generate_image", { prompt: "cat" }, { ...toolContext, mediaGrant: { sourceMessageId: randomUUID(), image: 1, video: 0 } });
    expect(published).toHaveLength(2);
    const copies = { ...toolContext, mediaGrant: { sourceMessageId: randomUUID(), image: 2, video: 0 } };
    await Promise.all([1, 2, 2].map(outputIndex => toolRegistry.execute("generate_image", { prompt: "cat", outputIndex }, copies)));
    expect(published).toHaveLength(4);
    expect((await db.getMessages(cid)).map(m => m.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(await db.regenerationSource(cid, runId, "owner", sourceMessageId)).toBeUndefined();
  });

  it("creates media task and receipt together under the active lease, then fences late delivery", async () => {
    const id = randomUUID(), runId = randomUUID(), messageId = randomUUID(), taskId = randomUUID(), userMessageId = randomUUID();
    await pool.query("INSERT INTO conversations(id,user_id,active_run_id) VALUES($1,'owner',$2)", [id, runId]);
    await db.addMessage(userMessageId, id, "user", "Generate a clip", { runId });
    const request = {
      taskId, messageId, runId, conversationId: id, userId: "owner", agentId: "general", type: "video.generate", model: "grok-imagine-video-1.5",
      job: { conversationId: id, assistantMessageId: messageId }, metadata: { taskId, chatGeneration: true, status: "generating" },
    };
    expect(await db.createChatGeneration({ ...request, userId: "other" })).toBe(false);
    expect(await db.createChatGeneration({ ...request, runId: randomUUID() })).toBe(false);
    expect(await db.getTask(taskId)).toBeNull();
    expect(await db.getGenerationMessage(messageId, id, "owner")).toBeNull();
    expect(await db.createChatGeneration(request)).toBe(true);
    expect(await db.deleteMessagesFromAndAfter(id, userMessageId)).toBe("paid_generation");
    expect(await db.failUnpublishedChatGeneration(taskId, messageId, "Queue unavailable")).toBe(true);
    expect(await db.getTask(taskId)).toMatchObject({ status: "failed" });
    expect(await db.getGenerationMessage(messageId, id, "owner")).toMatchObject({
      status: "failed", metadata: { status: "failed", chatGeneration: true, error: "Queue unavailable" },
    });

    const nextTaskId = randomUUID(), nextMessageId = randomUUID();
    expect(await db.createChatGeneration({
      ...request, taskId: nextTaskId, messageId: nextMessageId, job: { ...request.job, assistantMessageId: nextMessageId },
      metadata: { ...request.metadata, taskId: nextTaskId },
    })).toBe(true);
    await pool.query("UPDATE tasks SET status='running', attempts=1 WHERE id=$1", [nextTaskId]);
    expect(await db.failUnpublishedChatGeneration(nextTaskId, nextMessageId, "Late queue response")).toBe(false);
    await db.setTaskError(nextTaskId, "Worker could not initialize", "MODEL_AUTH_REQUIRED");
    expect(await db.getGenerationMessage(nextMessageId, id, "owner")).toMatchObject({ status: "failed", model: "grok-imagine-video-1.5" });
  });
});
