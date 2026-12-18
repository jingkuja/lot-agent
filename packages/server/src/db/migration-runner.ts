import type { SqliteDatabase } from "./sqlite.js";

/** The historical migrations are kept for reference and tested without loading them in the app. */
export interface QueryClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

export interface Migration<Client = QueryClient> {
  version: number;
  name: string;
  up(client: Client): Promise<void>;
}

export async function runMigrations(db: SqliteDatabase, migrations: Migration<SqliteDatabase>[]): Promise<void> {
  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i].version <= migrations[i - 1].version) throw new Error("migrations must be strictly ordered by version with no duplicates");
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (now())
  )`);
  const { rows } = await db.query<{ version: number; name: string }>("SELECT version, name FROM schema_migrations");
  const applied = new Map(rows.map(row => [row.version, row.name]));
  for (const { version, name } of migrations) {
    if (applied.has(version) && applied.get(version) !== name) throw new Error(`migration version ${version} conflict: ${name}`);
  }
  for (const { version, name, up } of migrations) {
    if (applied.has(version)) continue;
    try {
      await db.transaction(async client => {
        if ((await client.query("SELECT 1 FROM schema_migrations WHERE version=?", [version])).rowCount) return;
        await up(client);
        await client.query("INSERT INTO schema_migrations (version, name) VALUES (?, ?)", [version, name]);
      });
    } catch (cause) {
      throw new Error(`migration ${version} ("${name}") failed: ${String(cause)}`, { cause });
    }
  }
}
