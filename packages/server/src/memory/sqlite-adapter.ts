import type { MemoryEntry, PersistentMemoryAdapter } from "@lot-agent/core";
import type { SqliteDatabase } from "../db/sqlite.js";

interface MemoryRow {
  key: string;
  value: string;
  meta: string;
  created_at: string;
}

/** The main migration owns the schema. Every operation is scoped to the requesting user. */
export class SqliteMemoryAdapter implements PersistentMemoryAdapter {
  constructor(private readonly db: SqliteDatabase) {}

  async get(userId: string, key: string): Promise<string | undefined> {
    const { rows } = await this.db.query<{ value: string }>(
      "SELECT value FROM user_memory WHERE user_id = ? AND key = ?", [userId, key],
    );
    return rows[0]?.value;
  }

  async set(userId: string, key: string, value: string, meta?: Record<string, unknown>): Promise<void> {
    const now = new Date().toISOString();
    await this.db.query(
      `INSERT INTO user_memory (user_id, key, value, meta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, key) DO UPDATE SET
         value = excluded.value, meta = excluded.meta, updated_at = excluded.updated_at`,
      [userId, key, value, JSON.stringify(meta ?? {}), now, now],
    );
  }

  async delete(userId: string, key: string): Promise<void> {
    await this.db.query("DELETE FROM user_memory WHERE user_id = ? AND key = ?", [userId, key]);
  }

  list(userId: string): Promise<MemoryEntry[]> {
    return this.entries(userId);
  }

  search(userId: string, query: string): Promise<MemoryEntry[]> {
    return this.entries(userId, query);
  }

  private async entries(userId: string, query?: string): Promise<MemoryEntry[]> {
    const filter = query === undefined ? "" : "AND (instr(lower(key), lower(?)) > 0 OR instr(lower(value), lower(?)) > 0)";
    const { rows } = await this.db.query<MemoryRow>(
      `SELECT key, value, meta, created_at FROM user_memory WHERE user_id = ? ${filter}
       ORDER BY updated_at DESC, key ${query === undefined ? "" : "LIMIT 20"}`,
      query === undefined ? [userId] : [userId, query, query],
    );
    return rows.map(row => ({
      key: row.key,
      value: row.value,
      tier: "user",
      meta: JSON.parse(row.meta),
      createdAt: Date.parse(row.created_at),
    }));
  }
}
