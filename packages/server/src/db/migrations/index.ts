import type { SqliteDatabase } from "../sqlite.js";
import type { Migration } from "../migration-runner.js";
import { sqliteBaseline } from "./0121-sqlite-baseline.js";

// 0001–0120 document the retired server schema. Fresh local databases start here.
export const migrations: Migration<SqliteDatabase>[] = [sqliteBaseline];
