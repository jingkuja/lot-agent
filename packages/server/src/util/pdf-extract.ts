import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

/** Extract plain text from a web-fetched PDF inside an isolated worker thread. */
export function extractWebPdfText(bytes: Uint8Array, signal?: AbortSignal): Promise<string> {
  const workerEntry = import.meta.url.endsWith(".ts") ? "../workers/pdf-parser.ts" : "./workers/pdf-parser.js";
  const workerPath = fileURLToPath(new URL(workerEntry, import.meta.url));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("PARSER_CANCELLED"));
      return;
    }
    const source = workerPath.endsWith(".ts")
      ? new URL(
        "data:text/javascript," + encodeURIComponent(
          `import { tsImport } from ${JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href)};`
          + ` await tsImport(${JSON.stringify(pathToFileURL(workerPath).href)}, ${JSON.stringify(import.meta.url)});`
        )
      )
      : workerPath;
    const worker = new Worker(source, {
      workerData: { bytes: new Uint8Array(bytes) },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
      execArgv: [],
      stdout: true,
      stderr: true,
    });
    worker.stdout?.resume();
    worker.stderr?.resume();
    let settled = false;
    const finish = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      void worker.terminate();
      if (error) reject(error);
      else resolve(text ?? "");
    };
    const abort = () => finish(new Error("PARSER_CANCELLED"));
    const timer = setTimeout(() => finish(new Error("PARSER_TIMEOUT")), 12_000);
    signal?.addEventListener("abort", abort, { once: true });
    worker.on("message", (message: { ok?: boolean; text?: string; code?: string }) => {
      finish(message.ok ? undefined : new Error(message.code || "PARSER_FAILED"), message.text);
    });
    worker.once("error", () => finish(new Error("PARSER_FAILED")));
    worker.once("exit", () => {
      if (!settled) finish(new Error("PARSER_FAILED"));
    });
  });
}
