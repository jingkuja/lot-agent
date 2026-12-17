import { describe, it, expect, vi } from "vitest";
import type { Pool } from "pg";
import { runMigrations, type Migration, type QueryClient } from "./migration-runner.js";
import { migrations as registeredMigrations } from "./migrations/index.js";

/**
 * Fake `pg.Pool`/`PoolClient` pair that just records every `query()` call
 * (sql + params) in a shared array, and a `rowsFor` map so a test can control
 * what a specific query returns (e.g. pre-seeding `schema_migrations` rows).
 */
function fakePool(rowsFor: Record<string, unknown[]> = {}) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const released = { count: 0 };
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    for (const [pattern, rows] of Object.entries(rowsFor)) {
      if (sql.includes(pattern)) return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  });
  const client: QueryClient & { release: () => void } = {
    query,
    release: () => {
      released.count += 1;
    },
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { pool, calls, released, query };
}

function migration(version: number, name: string, up: Migration["up"]): Migration {
  return { version, name, up };
}

describe("runMigrations", () => {
  it("rejects out-of-order versions", async () => {
    const { pool } = fakePool();
    const migrations = [
      migration(2, "second", async () => {}),
      migration(1, "first", async () => {}),
    ];
    await expect(runMigrations(pool, migrations)).rejects.toThrow(/strictly ordered/);
  });

  it("rejects duplicate versions", async () => {
    const { pool } = fakePool();
    const migrations = [
      migration(1, "first", async () => {}),
      migration(1, "first-again", async () => {}),
    ];
    await expect(runMigrations(pool, migrations)).rejects.toThrow(/strictly ordered/);
  });

  it("runs a fresh database's migrations in order and records each", async () => {
    const { pool, calls, released } = fakePool();
    const ran: number[] = [];
    const migrations = [
      migration(1, "baseline", async () => {
        ran.push(1);
      }),
      migration(2, "second", async () => {
        ran.push(2);
      }),
    ];

    await runMigrations(pool, migrations);

    expect(ran).toEqual([1, 2]);
    const sqls = calls.map((c) => c.sql);
    // advisory lock before the schema_migrations table is created
    const lockIdx = sqls.findIndex((s) => s.includes("pg_advisory_lock"));
    const createIdx = sqls.findIndex((s) => s.includes("CREATE TABLE IF NOT EXISTS schema_migrations"));
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(createIdx).toBeGreaterThan(lockIdx);

    const inserts = calls.filter((c) => c.sql.includes("INSERT INTO schema_migrations"));
    expect(inserts.map((c) => c.params)).toEqual([
      [1, "baseline"],
      [2, "second"],
    ]);

    expect(sqls).toContain("BEGIN");
    expect(sqls).toContain("COMMIT");
    expect(sqls.some((s) => s.includes("pg_advisory_unlock"))).toBe(true);
    expect(released.count).toBe(1);
  });

  it("skips already-applied versions and only runs the missing ones", async () => {
    const { pool } = fakePool({
      "SELECT version, name FROM schema_migrations": [{ version: 1, name: "baseline" }],
    });
    const ran: number[] = [];
    const migrations = [
      migration(1, "baseline", async () => {
        ran.push(1);
      }),
      migration(2, "second", async () => {
        ran.push(2);
      }),
    ];

    await runMigrations(pool, migrations);

    expect(ran).toEqual([2]);
  });

  it("rejects a reused version before running any pending migration", async () => {
    const { pool, calls, released } = fakePool({
      "SELECT version, name FROM schema_migrations": [{ version: 32, name: "comic-drama" }],
    });
    const up = vi.fn(async () => {});
    await expect(runMigrations(pool, [
      migration(31, "earlier-pending", up),
      migration(32, "virtual-payment", up),
    ])).rejects.toThrow(/32.*comic-drama.*virtual-payment/);
    expect(up).not.toHaveBeenCalled();
    expect(calls.some(({ sql }) => sql === "BEGIN")).toBe(false);
    expect(calls.some(({ sql }) => sql.includes("pg_advisory_unlock"))).toBe(true);
    expect(released.count).toBe(1);
  });

  it("allows a new version after a migration belonging to another branch", async () => {
    const { pool, calls } = fakePool({
      "SELECT version, name FROM schema_migrations": [{ version: "32", name: "comic-drama" }],
    });
    const up = vi.fn(async () => {});
    await runMigrations(pool, [migration(33, "virtual-payment", up)]);
    expect(up).toHaveBeenCalledOnce();
    expect(calls.filter(({ sql }) => sql.includes("INSERT INTO schema_migrations")).map(({ params }) => params))
      .toEqual([[33, "virtual-payment"]]);
  });

  it.each(["comic-drama", "virtual-payment"])("runs payment version 33 when version 32 is already recorded as %s", async (name) => {
    const { pool, calls } = fakePool({
      "SELECT version, name FROM schema_migrations": [
        ...registeredMigrations.filter(({ version }) => version < 32).map(({ version, name }) => ({ version, name })),
        { version: 32, name },
      ],
    });
    await runMigrations(pool, registeredMigrations);
    expect(calls.filter(({ sql }) => sql.includes("INSERT INTO schema_migrations")).map(({ params }) => params))
      .toEqual([
        [33, "virtual-payment"], [34, "agent-run-state"], [35, "kling-voice-tasks"], [36, "marketing-video-projects"],
        [37, "feishu-integration"], [38, "feishu-personal-channel"], [39, "marketing-reference-analysis"],
        [40, "marketing-automatic-creation"], [41, "marketing-shot-durations"], [42, "marketing-text-operations"],
        [43, "marketing-analysis-retention"], [44, "marketing-result-recovery"], [45, "marketing-analysis-uploads"],
        [46, "marketing-video-queue"], [47, "marketing-private-materials"], [48, "deployment-feedback-request-id"],
        [49, "marketing-unknown-release"], [50, "marketing-text-operation-kinds"], [51, "task-error-code"], [52, "digital-twin-voices"],
        [53, "marketing-shot-revisions"], [54, "marketing-text-cancelled"], [55, "marketing-video-narrations"], [56, "digital-presenter"],
        [57, "marketing-clip-gateway-failures"], [58, "marketing-video-key-arts"], [59, "task-timing"],
        [60, "presenter-clip-gateway-failures"],
        [61, "marketing-background-requests"], [62, "marketing-private-outputs"], [63, "marketing-draft-snapshots"],
        [64, "marketing-analysis-no-response"], [65, "marketing-analysis-submitted"], [66, "marketing-key-art-started"], [67, "asset-review-flags"],
        [68, "employee-settings"], [69, "draft-dismissed"], [70, "discovery-mode"], [71, "employee-briefs"],
        [72, "employee-work-preferences"], [73, "employee-schedules"],
        [74, "marketing-product-documents"], [75, "product-document-imports"], [76, "product-document-ocr-pages"],
        [77, "employee-assignments"], [78, "assignment-decisions"], [79, "assignment-team"],
        [80, "business-profile"], [81, "marketing-product-images"], [82, "image-call-receipts"], [83, "image-asset-roles"],
        [84, "comic-drama-workspace"], [85, "comic-drama-library"], [86, "comic-drama-cast"], [87, "comic-drama-generation"], [88, "comic-drama-video"],
        [89, "comic-drama-edits"], [90, "comic-drama-renders"], [91, "comic-drama-delivery"],
        [92, "comic-drama-director-actions"], [93, "comic-drama-operations"], [94, "comic-drama-speech-release"],
        [95, "comic-drama-v1-features"], [96, "assignment-schedules"], [97, "comic-drama-v1-remediation"],
        [98, "comic-video-credits"], [99, "comic-drama-material-generation"],
        [100, "comic-drama-reference-video"], [101, "comic-drama-settlements"],
        [102, "comic-drama-hierarchy"], [103, "comic-drama-queues"], [104, "comic-drama-preparation"],
        [105, "comic-drama-character-drama"], [106, "comic-drama-render-deletion"], [107, "comic-drama-ephemeral-preview"],
        [108, "comic-drama-edit-tasks"], [109, "volc-assets"], [110, "comic-drama-voices"], [111, "comic-drama-character-gender"],
        [112, "comic-drama-video-take-archive"], [113, "comic-drama-style-profiles"], [114, "comic-drama-library-deletion"],
        [115, "comic-drama-material-drama"], [116, "comic-drama-temporary-voices"], [117, "model-settings"],
        [118, "prune-audio-portrait-model-settings"],
        [119, "chat-submission-key"], [120, "model-identity"]]);
    expect(calls.some(({ sql }) => sql.includes("CREATE TABLE IF NOT EXISTS virtual_payment_orders"))).toBe(true);
  });

  it("rolls back, unlocks, and releases without recording when up() throws", async () => {
    const { pool, calls, released } = fakePool();
    const migrations = [
      migration(1, "boom", async () => {
        throw new Error("kaboom");
      }),
    ];

    await expect(runMigrations(pool, migrations)).rejects.toThrow(/boom.*kaboom/s);

    const sqls = calls.map((c) => c.sql);
    expect(sqls).toContain("ROLLBACK");
    expect(sqls.some((s) => s.includes("INSERT INTO schema_migrations"))).toBe(false);
    expect(sqls.some((s) => s.includes("pg_advisory_unlock"))).toBe(true);
    expect(released.count).toBe(1);
  });
});
