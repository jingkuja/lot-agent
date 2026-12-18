import { createHash } from "node:crypto";
import type { SqliteDatabase } from "../db/sqlite.js";

/** Stable cache key for a generation request (order-independent over input keys). */
export function genCacheKey(type: string, input: unknown): string {
  const hash = createHash("sha256").update(stableStringify(input)).digest("hex");
  return `gen:${type}:${hash}`;
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const obj = v as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k]))
    .join(",")}}`;
}

export class GenCache {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly ttlSec = 86400
  ) {}

  async get<T>(key: string): Promise<T | null> {
    const { rows } = await this.db.query<{ value: string }>(
      "SELECT value FROM generation_cache WHERE key = ? AND expires_at > ?", [key, Date.now()],
    );
    return rows[0] ? JSON.parse(rows[0].value) as T : null;
  }

  async set(key: string, value: unknown): Promise<void> {
    const now = Date.now();
    await this.db.query("DELETE FROM generation_cache WHERE expires_at <= ?", [now]);
    await this.db.query(
      `INSERT INTO generation_cache (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [key, JSON.stringify(value), now + this.ttlSec * 1000],
    );
  }
}
