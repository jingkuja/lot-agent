import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { DB } from "../db/database.js";
import { SqliteFeishuRepository } from "./repository.js";
import type { FeishuConnection, FeishuInboxJob } from "@lot-agent/core";

describe("Feishu SQLite migration and queue integration", () => {
  let db: DB, repo: SqliteFeishuRepository;
  const revision = randomUUID();
  const job = (user: string, text = "hello"): FeishuInboxJob => ({
    user_id: user, revision, text, chat_id: "oc_test", message_id: `om_${randomUUID()}`,
  });
  const bind = async (user: string) => repo.withUser(user, async store => {
    const c: FeishuConnection = {
      user_id: user, app_id: `cli_${user}`, app_secret: "encrypted-fixture", open_id: `ou_${user}`, tenant_key: "tenant", name: user,
      access_token: "encrypted", refresh_token: "encrypted", expires_at: Date.now() + 3600_000, scopes: ["contact:user:search"], revision,
    };
    await store.saveConnection(c);
    return store.conversation();
  });
  beforeAll(async () => {
    db = new DB({ path: ":memory:" });
    await db.migrate();
    repo = new SqliteFeishuRepository(db.pool);
  });
  afterAll(async () => { await db?.close(); });

  it("retains connections and ordered messages across startup, including duplicate text", async () => {
    const cid = await bind("restart");
    const jobs = [job("restart", "same task"), job("restart", "/help"), job("restart", "same task")];
    for (const message of jobs) {
      await repo.enqueue(message);
      const running = (await repo.claim())!;
      expect(await repo.active(running)).toBe(true);
      await repo.recordResult(running, message.message_id, "completed");
      await repo.finish(running.message_id, "completed");
    }
    await db.migrate();
    const reopened = new SqliteFeishuRepository(db.pool);
    expect(await reopened.findSender("cli_restart", "tenant", "ou_restart")).toMatchObject({ scopes: ["contact:user:search"] });
    expect(await reopened.connections()).toContainEqual(expect.objectContaining({ user_id: "restart", scopes: ["contact:user:search"] }));
    expect(await reopened.withUser("restart", store => store.conversation())).toBe(cid);
    const messages = await db.getMessages(cid);
    expect(messages.map(m => m.content)).toEqual(jobs.flatMap(j => [j.text, j.message_id]));
    expect(messages.map(m => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await reopened.enqueue(jobs[0])).toBe(false);
  });

  it("serializes credential changes without holding SQLite during a network call", async () => {
    await bind("network");
    let release!: () => void, started!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { started = resolve; });
    const pending = repo.withUser("network", async store => {
      const row = (await store.connection())!;
      started();
      await waiting;
      await store.saveConnection({ ...row, name: "updated" });
    }, { remote: true });
    await ready;
    const read = repo.withUser("network", store => store.connection());
    try {
      await bind("other-network");
    } finally {
      release();
    }
    await pending;
    expect(await read).toMatchObject({ name: "updated" });
    await expect(repo.withUser("network", async store => {
      await store.disconnect();
      throw new Error("rollback");
    })).rejects.toThrow("rollback");
    expect(await repo.withUser("network", store => store.connection())).toMatchObject({ name: "updated" });
  });

  it("keeps one pinned conversation across concurrent creates and paginates past it",async () => {
    const ids=await Promise.all([bind("pin"),bind("pin")]); expect(ids[0]).toBe(ids[1]);
    const ordinary=randomUUID(); await db.createConversation(ordinary,"ordinary",undefined,undefined,"general","pin");
    await db.addMessage(randomUUID(),ordinary,"user","newer conversation");
    const first=await db.listConversations("pin",{ limit:1 }); expect(first[0].id).toBe(ids[0]);
    const next=await db.listConversations("pin",{ limit:1,cursorId:first[0].id }); expect(next[0].id).toBe(ordinary);
    expect(await db.listConversations("someone-else",{ limit:1,cursorId:ids[0] })).toEqual([]);
  });
  it("deduplicates messages, preserves FIFO per user, and lets another user run concurrently",async () => {
    const ca=await bind("queue_a"),cb=await bind("queue_b");
    const a1=job("queue_a"),a2=job("queue_a"),b1=job("queue_b");
    expect((await Promise.all([repo.enqueue(a1),repo.enqueue(a1)])).sort()).toEqual([false,true]);
    await repo.enqueue(a2); await repo.enqueue(b1);
    // Transaction timestamps can precede lock acquisition; transcript sequence is authoritative.
    await db.pool.query("UPDATE feishu_inbox SET created_at=$2 WHERE message_id=$1", [a2.message_id, new Date(Date.now() - 86_400_000).toISOString()]);
    const claimed=(await Promise.all([repo.claim(),repo.claim(),repo.claim()])).filter((j): j is FeishuInboxJob => !!j);
    expect(claimed).toHaveLength(2);
    expect(new Set(claimed.map(j => j.user_id)).size).toBe(2);
    expect(claimed.find(j => j.user_id==="queue_a")!.message_id).toBe(a1.message_id);
    expect((await db.getMessages(ca)).length).toBe(4); expect((await db.getMessages(cb)).length).toBe(2);
    for (const j of claimed) { await repo.recordResult(j,`result ${j.user_id}`,"completed"); await repo.finish(j.message_id,"completed"); }
    const last=(await repo.claim())!; expect(last.message_id).toBe(a2.message_id);
    await repo.recordResult(last,"reply result","completed"); await repo.finish(last.message_id,"reply_unknown");
    expect((await db.getMessages(ca)).at(-1)).toMatchObject({ content:"reply result",metadata:expect.objectContaining({ feishuStatus:"reply_unknown" }) });
  });
  it("cancels running and pending tasks across workers without releasing a live slot prematurely",async () => {
    const cid=await bind("cancel"); const first=job("cancel"),second=job("cancel");
    await repo.enqueue(first); const running=(await repo.claim())!; await repo.enqueue(second);
    const cancel=job("cancel","/cancel"); await repo.enqueue(cancel);
    expect(await repo.active(running)).toBe(false); expect(await repo.claim()).toBeNull();
    expect((await db.getMessages(cid))[3]).toMatchObject({ content:"任务已取消。" });
    await repo.recordResult(running,"任务已取消。","cancelled"); await repo.finish(running.message_id,"cancelled");
    const command=(await repo.claim())!; expect(command.message_id).toBe(cancel.message_id);
    await repo.recordResult(command,"cancelled","completed"); await repo.finish(command.message_id,"completed");
    const rebound=await bind("cancel"); expect(rebound).toBe(cid);
    const pending=job("cancel"); await repo.enqueue(pending);
    await repo.withUser("cancel",s => s.disconnect());
    expect(await repo.claim()).toBeNull(); expect(await repo.enqueue(job("cancel"))).toBe(false);
    expect((await db.getMessages(cid)).at(-1)?.metadata.feishuStatus).toBe("cancelled");
  });
  it("marks crashed work unknown and never replays it",async () => {
    const cid=await bind("crash"); const pending=job("crash"); await repo.enqueue(pending);
    const running=(await repo.claim())!;
    await db.pool.query("UPDATE feishu_inbox SET started_at=$2 WHERE message_id=$1",
      [running.message_id, new Date(Date.now() - 36 * 60_000).toISOString()]);
    expect(await repo.claim()).toBeNull();
    expect((await db.getMessages(cid)).at(-1)?.metadata.feishuStatus).toBe("unknown");
    expect((await db.pool.query("SELECT active_run_id FROM conversations WHERE id=$1",[cid])).rows[0].active_run_id).toBeNull();
    await repo.recordResult(running,"late stale worker","completed");
    expect((await db.getMessages(cid)).at(-1)?.content).toContain("不会自动重试");
  });
});
