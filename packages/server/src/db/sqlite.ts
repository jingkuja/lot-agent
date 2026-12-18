import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { createRequire } from "node:module";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

function bind(value: unknown): SQLInputValue {
  if (value == null) return null;
  if (typeof value === "boolean") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint" || value instanceof Uint8Array) return value;
  throw new TypeError("Serialize objects explicitly before storing them in SQLite");
}

/** One database owner per data directory. Only the transaction's own async context can use its connection until commit. */
export class SqliteDatabase {
  private readonly db: InstanceType<typeof DatabaseSync>;
  private readonly owner = new AsyncLocalStorage<symbol>();
  private active?: symbol;
  private tail: Promise<void> = Promise.resolve();

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    try {
      // Keep the file lock for this connection's lifetime. A second scheduler must never recover a live job.
      this.db.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; COMMIT;");
      this.db.function("uuid", () => randomUUID());
      this.db.function("now", () => new Date().toISOString());
      this.db.function("merge_metadata", (current, patch) => JSON.stringify({ ...JSON.parse(String(current)), ...JSON.parse(String(patch)) }));
      this.db.function("storage_key", (url) => {
        const match = /^(?:https?:\/\/[^/]+)?\/static\/(?:assets|uploads)\/([a-zA-Z0-9_-]+[.][a-zA-Z0-9]+)(?:[?#].*)?$/.exec(String(url));
        return match?.[1] ?? null;
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private async serialize<T>(work: () => T | Promise<T>): Promise<T> {
    if (this.active && this.owner.getStore() === this.active) return work();
    const next = this.tail.then(work);
    this.tail = next.then(() => {}, () => {});
    return next;
  }

  async query<T = any>(sql: string, params: readonly unknown[] = []): Promise<{ rows: T[]; rowCount: number }> {
    return this.serialize(() => {
      const statement = this.db.prepare(sql);
      // SQLite binds $1, $2, … as named parameters, including repeated or out-of-order references.
      const args = params.map(bind);
      const named = /\$\d+/.test(sql) ? Object.fromEntries(args.map((value, i) => ["$" + (i + 1), value])) : undefined;
      if (statement.columns().length) {
        const rows = (named ? statement.all(named) : statement.all(...args)) as T[];
        return { rows, rowCount: rows.length };
      }
      const { changes } = named ? statement.run(named) : statement.run(...args);
      return { rows: [], rowCount: Number(changes) };
    });
  }

  async exec(sql: string): Promise<void> {
    return this.serialize(() => this.db.exec(sql));
  }

  async transaction<T>(work: (client: SqliteDatabase) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    return this.serialize(async () => {
      signal?.throwIfAborted();
      // A repository operation may participate in a wider task + message transaction.
      // Use savepoints for sequential inner operations so a caught error cannot leak partial changes.
      const outer = this.active;
      this.db.exec(outer ? "SAVEPOINT nested" : "BEGIN IMMEDIATE");
      this.active = outer ?? Symbol();
      try {
        const result = await this.owner.run(this.active, work, this);
        signal?.throwIfAborted();
        this.db.exec(outer ? "RELEASE nested" : "COMMIT");
        return result;
      } catch (error) {
        if (this.db.isTransaction) this.db.exec(outer ? "ROLLBACK TO nested; RELEASE nested" : "ROLLBACK");
        throw error;
      } finally {
        this.active = outer;
      }
    });
  }

  async end(): Promise<void> {
    return this.serialize(() => { if (this.db.isOpen) this.db.close(); });
  }
}
