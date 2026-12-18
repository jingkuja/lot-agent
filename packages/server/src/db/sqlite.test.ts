import { mkdtemp, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB } from "./database.js";
import { ensureMasterKey } from "../auth/local-key.js";
import { SecretBox } from "../auth/secret-box.js";

describe("local profile", () => {
  let db: DB;
  let dir: string;
  function open() {
    const key = ensureMasterKey(dir);
    return new DB({ path: join(dir, "agent.db") }, new SecretBox(key));
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lot sqlite "));
    db = open();
    await db.migrate();
  });
  afterEach(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("excludes another scheduler, reopens encrypted data, and refuses to replace a missing master key", async () => {
    expect(open).toThrow(/locked/);
    expect((await db.pool.query("PRAGMA journal_mode")).rows[0].journal_mode).toBe("wal");
    const user = await db.upsertUserByExternalId({ externalUserId: 0, username: "local", apiKeys: [{ apiKey: "fixture" }] });
    expect((await db.pool.query("SELECT api_key FROM users")).rows[0].api_key).toMatch(/^enc:v1:/);
    await db.close();
    db = open();
    await db.migrate();
    expect(await db.getUserApiKeys(user.id)).toEqual([{ apiKey: "fixture" }]);
    await db.close();
    await unlink(join(dir, ".master-key"));
    expect(open).toThrow("Restore");
  });

  it("keeps external transcripts out of local reads and paginates local chats with tied timestamps", async () => {
    for (const id of ["a", "b", "c"]) {
      await db.createConversation(id, id);
      await db.addMessage("m-" + id, id, "user", "saved");
    }
    await db.pool.query("UPDATE conversations SET updated_at = '2026-01-01T00:00:00Z'");
    await db.pool.query("UPDATE conversations SET channel = 'external' WHERE id = 'b'");
    expect(await db.getConversation("b")).toBeNull();
    expect(await db.getMessages("b")).toHaveLength(1);
    expect((await db.listConversations("default")).map(row => row.id)).toEqual(["c", "a"]);
    expect((await db.listConversations("default", { limit: 1, cursorId: "c" })).map(row => row.id)).toEqual(["a"]);
  });

  it("only rolls back a failed inner operation, and rolls back the outer transaction on cancellation", async () => {
    await db.pool.transaction(async () => {
      await db.createConversation("c", "test");
      await db.addMessage("a", "c", "user", "first");
      await expect(db.addMessage("a", "c", "user", "duplicate")).rejects.toThrow("UNIQUE");
      await db.addMessage("b", "c", "assistant", "second");
    });
    const cancel = new AbortController();
    await expect(db.pool.transaction(async () => {
      await db.addMessage("c", "c", "user", "lost");
      cancel.abort(new Error("cancelled"));
    }, cancel.signal)).rejects.toThrow("cancelled");
    expect((await db.getMessages("c")).map(m => m.seq)).toEqual([1, 2]);
  });

  it("releases interrupted leases at startup and keeps unknown writes visible for verification", async () => {
    await db.createConversation("c", "test");
    await db.claimConversationRun("c", "run", 600000);
    await db.pool.query("INSERT INTO agent_runs(id,conversation_id,user_id,goal) VALUES('run','c','default','goal')");
    for (const effect of ["read", "write"]) {
      await db.pool.query(`INSERT INTO agent_steps(id,run_id,iteration,tool_call_id,tool_name,effect,input,input_hash,status)
        VALUES ($1,'run',1,$1,'tool',$1,'{}','hash','running')`, [effect]);
    }
    await db.close();
    db = open();
    await db.migrate();
    await db.recoverInterruptedRuns();
    expect(await db.claimConversationRun("c", "next", 600000)).toBe(true);
    expect((await db.pool.query("SELECT status FROM agent_steps ORDER BY effect")).rows).toEqual([{ status: "failed" }, { status: "unknown_outcome" }]);
    expect((await db.pool.query("SELECT status FROM agent_runs")).rows).toEqual([{ status: "unknown_outcome" }]);
  });

  it("prevents cross-owner projects and keeps usage logs and summaries idempotent", async () => {
    await db.createConversationProject("p", "owner", "Project");
    await expect(db.createConversation("c", "title", undefined, undefined, "general", "other", {}, "p")).rejects.toThrow("FOREIGN KEY");
    const usage = { userId: "owner", modelId: "m", modelType: "llm", inputCount: 9, outputCount: 2, totalCost: 0.33, idempotencyKey: "u" };
    await db.writeUsageLog(usage);
    await db.writeUsageLog(usage);
    expect(await db.getUsageSummary("owner", "day")).toEqual([{ key: new Date().toISOString().slice(0,10), total_cost: 0.33, count: 1 }]);
    expect(await db.getDailySpend("owner")).toBe(0.33);
    expect(await db.getMonthlySpend("owner")).toBe(0.33);
    expect(await db.getTotalSpend("other")).toBe(0);
  });
});
