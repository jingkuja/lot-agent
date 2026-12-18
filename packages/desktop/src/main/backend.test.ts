import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadMasterKey, startBackend } from "./backend.js";

let root: string;
let userData: string;
const cipher = {
  encrypt: (plain: string) => Buffer.from(plain.split("").reverse().join("")),
  decrypt: (encrypted: Buffer) => encrypted.toString().split("").reverse().join(""),
};
const entry = () => join(root, "packages/server/dist/index.js");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lot app "));
  userData = join(root, "test profile");
  mkdirSync(join(root, "packages/server/dist"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("standalone backend", () => {
  it("preserves the same encrypted key and refuses to overwrite damaged data", () => {
    const key = loadMasterKey(userData, cipher);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(loadMasterKey(userData, cipher)).toBe(key);
    const file = join(userData, "master-key.enc");
    expect(readFileSync(file, "utf8")).not.toBe(key);
    writeFileSync(file, "corrupt");
    expect(() => loadMasterKey(userData, cipher)).toThrow();
    expect(readFileSync(file, "utf8")).toBe("corrupt");
  });

  it("refuses to create a replacement key for an existing database", () => {
    mkdirSync(join(userData, "data"), { recursive: true });
    writeFileSync(join(userData, "data", "agent.db"), "");
    expect(() => loadMasterKey(userData, cipher)).toThrow("master-key.enc");
  });

  it("waits for readiness, isolates credentials and gracefully disconnects", async () => {
    writeFileSync(entry(), `
      const { PORT, LOT_ROOT, LOT_DATA_DIR, LOT_LOCAL_TOKEN, SECRET_MASTER_KEY, DEBUG, VITEST } = process.env;
      if (PORT !== "0" || VITEST || DEBUG || !LOT_ROOT || !SECRET_MASTER_KEY || LOT_LOCAL_TOKEN.length !== 64) process.exit(2);
      process.on("disconnect", () => {
        require("node:fs").writeFileSync(require("node:path").join(LOT_DATA_DIR, "closed"), "ok");
        process.exit(0);
      });
      console.log("Waiting");
      console.log("LOT_AGENT_READY=7890");
    `);
    const onExit = vi.fn();
    const child = await startBackend({ root, userData, cipher, onExit });
    try {
      expect(child.url).toBe("http://127.0.0.1:7890");
      expect(child.token).toMatch(/^[a-f0-9]{64}$/);
      expect(child.token).not.toBe(loadMasterKey(userData, cipher));
    } finally {
      await child.close();
    }
    expect(readFileSync(join(userData, "data/closed"), "utf8")).toBe("ok");
    expect(onExit).not.toHaveBeenCalled();
  });

  it("does not fall back to a remote server when local startup fails", async () => {
    writeFileSync(entry(), 'console.log("LOT_AGENT_READY=99999"); process.exit(1);');
    await expect(startBackend({ root, userData, cipher, onExit: vi.fn() })).rejects.toThrow("内置服务启动失败");
  });
});
