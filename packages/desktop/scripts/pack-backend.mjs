import { spawnSync } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Arch } from "electron-builder";
import yaml from "js-yaml";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const workspaces = ["packages/server", "packages/core"];

// Install into a disposable workspace, never the developer's checkout. A
// hoisted tree with a materialized core link also works inside Windows NSIS.
// Resolve sharp, libvips and canvas for each target, including cross-builds.
export async function afterPack(context) {
  const platform = context.electronPlatformName;
  const arch = Arch[context.arch];
  const runtime = join(context.packager.getResourcesDir(context.appOutDir), "runtime");
  const stage = await mkdtemp(join(tmpdir(), "lot-backend-"));
  try {
    const cli = process.env.npm_execpath;
    if (!cli) throw new Error("Use pnpm dist:desktop to package the backend");
    const lock = yaml.load(await readFile(join(root, "pnpm-lock.yaml"), "utf8"));
    lock.importers = Object.fromEntries([".", ...workspaces].map(name => [name, lock.importers[name]]));
    await writeFile(join(stage, "pnpm-lock.yaml"), yaml.dump(lock));
    await writeFile(join(stage, "pnpm-workspace.yaml"), yaml.dump({
      packages: workspaces,
      nodeLinker: "hoisted",
      supportedArchitectures: { os: [platform], cpu: [arch] },
    }));
    await cp(join(root, "package.json"), join(stage, "package.json"));
    for (const dir of workspaces) {
      await mkdir(join(stage, dir), { recursive: true });
      await cp(join(root, dir, "package.json"), join(stage, dir, "package.json"));
      await cp(join(root, dir, "dist"), join(stage, dir, "dist"), {
        recursive: true,
        filter: name => !name.endsWith(".map") && !name.endsWith(".d.ts"),
      });
    }
    const result = spawnSync(process.execPath, [cli, "install", "--prod", "--ignore-scripts", "--frozen-lockfile", "--prefer-offline"], {
      cwd: stage,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Cannot package server dependencies for ${platform}-${arch}`);

    const copyOptions = {
      recursive: true,
      dereference: true,
      filter: file => !basename(file).startsWith("."),
    };
    await cp(join(stage, "node_modules"), join(runtime, "node_modules"), copyOptions);
    await cp(join(stage, "packages/server"), join(runtime, "packages/server"), copyOptions);
    // Do not embed a developer's credentials, MCP commands, or local configuration.
    await mkdir(join(runtime, "config"), { recursive: true });
    await writeFile(join(runtime, "config/mcp-servers.json"), '{"servers":[]}\n');
    await access(join(runtime, "packages/server/dist/index.js"));
    await access(join(runtime, "packages/server/dist/workers/pdf-parser.js"));
    await access(join(runtime, "packages/server/node_modules/@lot-agent/core/dist/index.js"));
    if (["darwin", "win32"].includes(platform)) {
      await access(join(runtime, "node_modules/@img", `sharp-${platform}-${arch}`));
      await access(join(runtime, "node_modules/@napi-rs", `canvas-${platform}-${arch}${platform === "win32" ? "-msvc" : ""}`));
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
