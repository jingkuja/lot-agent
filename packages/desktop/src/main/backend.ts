import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { TokenCipher } from "./secure-token.js";

/** Losing a key is different from losing a login token. Never silently replace an unreadable key. */
export function loadMasterKey(userData: string, cipher: TokenCipher): string {
  const file = path.join(userData, "master-key.enc");
  if (existsSync(file)) {
    const key = cipher.decrypt(readFileSync(file));
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("无法读取本地数据库密钥");
    return key;
  }
  if (existsSync(path.join(userData, "data", "agent.db"))) throw new Error("缺少本地数据库密钥，请恢复 master-key.enc");
  const key = randomBytes(32).toString("hex");
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  writeFileSync(file, cipher.encrypt(key), { mode: 0o600, flag: "wx" });
  return key;
}

export interface LocalBackend {
  url: string;
  token: string;
  close(): Promise<void>;
}

export async function startBackend(options: {
  root: string;
  userData: string;
  cipher: TokenCipher;
  onExit: () => void;
}): Promise<LocalBackend> {
  const token = randomBytes(32).toString("hex");
  const data = path.join(options.userData, "data");
  const entry = path.join(options.root, "packages/server/dist/index.js");
  if (!existsSync(entry)) throw new Error("找不到内置服务，请重新构建或安装应用");
  const key = loadMasterKey(options.userData, options.cipher);
  mkdirSync(data, { recursive: true, mode: 0o700 });

  // Use Electron's own Node runtime. Exclude shell credentials, Node preloads
  // and developer database overrides from the desktop profile.
  const env: NodeJS.ProcessEnv = {};
  const pass = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "WINDIR"];
  for (const name of pass) if (process.env[name] !== undefined) env[name] = process.env[name];
  const child = fork(entry, [], {
    execPath: process.execPath,
    execArgv: [],
    cwd: options.root,
    env: {
      ...env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      LOT_ROOT: options.root,
      LOT_DATA_DIR: data,
      LOT_LOCAL_TOKEN: token,
      SECRET_MASTER_KEY: key,
      PORT: "0",
    },
    silent: true,
  });
  child.stderr!.resume();
  const lines = createInterface({ input: child.stdout! });
  let closing = false;
  let ready = false;
  const exited = new Promise<void>((resolve) => {
    child.once("error", () => { if (!child.pid) resolve(); });
    child.once("exit", () => {
      resolve();
      if (ready && !closing) options.onExit();
    });
  });
  const close = async () => {
    if (!closing) {
      closing = true;
      // The server shuts down on IPC disconnect, including when the parent crashes.
      if (child.connected) child.disconnect();
      const timer = setTimeout(() => child.kill("SIGKILL"), 6000);
      void exited.then(() => clearTimeout(timer));
    }
    await exited;
  };
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("内置服务启动超时")), 30000);
      const fail = () => {
        clearTimeout(timer);
        reject(new Error("内置服务启动失败，请检查应用安装及本地数据目录"));
      };
      child.on("error", fail);
      void exited.then(fail);
      lines.on("line", (line) => {
        const match = /^LOT_AGENT_READY=(\d{1,5})$/.exec(line);
        if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return;
        clearTimeout(timer);
        ready = true;
        resolve(`http://127.0.0.1:${match[1]}`);
      });
    });
    return { url, token, close };
  } catch (error) {
    await close();
    throw error;
  }
}
