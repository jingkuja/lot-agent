import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Plain Node installations have no Electron safeStorage. Keep a private key outside the served subdirectories. */
export function ensureMasterKey(data: string): string {
  const path = join(data, ".master-key");
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (!existsSync(path)) {
    if (existsSync(join(data, "agent.db"))) {
      throw new Error("The local database already exists. Restore its .master-key or set the original SECRET_MASTER_KEY.");
    }
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  }
  const key = readFileSync(path, "utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid local database key");
  return key;
}
