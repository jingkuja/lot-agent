import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations, type Migration } from "./migration-runner.js";
import { migrations } from "./migrations/index.js";
import { SqliteDatabase } from "./sqlite.js";

describe("SQLite migrations", () => {
  let db: SqliteDatabase;
  const first: Migration<SqliteDatabase> = {
    version: 1, name: "first", up: client => client.exec("CREATE TABLE first(id INTEGER PRIMARY KEY)"),
  };
  beforeEach(() => { db = new SqliteDatabase(":memory:"); });
  afterEach(() => db.end());

  it("starts at the local baseline, tolerates another startup, and enforces foreign keys", async () => {
    await runMigrations(db, migrations);
    await runMigrations(db, migrations);
    expect((await db.query("SELECT version, name FROM schema_migrations ORDER BY version")).rows)
      .toEqual(migrations.map(({ version, name }) => ({ version, name })));
    expect(migrations[0]).toMatchObject({ version: 121, name: "sqlite-baseline" });
    await expect(db.query("INSERT INTO messages(seq,conversation_id,role) VALUES (1,'missing','user')")).rejects.toThrow(/FOREIGN KEY/);
  });

  it("rejects duplicate, unordered, and conflicting versions before applying other changes", async () => {
    const second = { ...first, version: 2 };
    for (const invalid of [[first, first], [second, first]]) {
      await expect(runMigrations(db, invalid)).rejects.toThrow("strictly ordered");
    }
    await runMigrations(db, [second]);
    await expect(runMigrations(db, [first, { ...second, name: "other" }])).rejects.toThrow("conflict");
    expect((await db.query("SELECT version FROM schema_migrations")).rows).toEqual([{ version: 2 }]);
  });

  it("rolls back a broken migration and retries only the missing one", async () => {
    const next = { version: 2, name: "next", up: (client: SqliteDatabase) => client.exec("CREATE TABLE next(id INTEGER);") };
    await expect(runMigrations(db, [first, { ...next, async up(client) {
      await next.up(client);
      throw new Error("broken");
    } }])).rejects.toThrow("broken");
    expect((await db.query("SELECT version FROM schema_migrations")).rows).toEqual([{ version: 1 }]);
    await runMigrations(db, [first, next]);
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }]);
  });
});
