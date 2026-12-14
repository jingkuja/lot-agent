import { parentPort, workerData } from "node:worker_threads";
import { PDFParse } from "pdf-parse";

const MAX_EXTRACTED_CHARACTERS = 500_000;
const input = workerData as { bytes?: Uint8Array };

async function run() {
  if (!input?.bytes) throw new Error("DOCUMENT_MISSING");
  if (input.bytes.byteLength > 50 * 1024 * 1024) throw new Error("DOCUMENT_TOO_LARGE");
  const parser = new PDFParse({ data: input.bytes });
  try {
    const info = await parser.getInfo();
    if (info.total > 500) throw new Error("TOO_MANY_PAGES");
    const parsed = await parser.getText();
    const parts: string[] = [];
    let total = 0;
    for (const page of parsed.pages) {
      const text = page.text.trim();
      if (!text) continue;
      total += page.text.length;
      if (total > MAX_EXTRACTED_CHARACTERS) throw new Error("TEXT_LIMIT_EXCEEDED");
      parts.push(page.text);
    }
    if (!parts.length) throw new Error("OCR_REQUIRED");
    const joined = parts.join("\n\n");
    if (joined.includes("\u0000") || joined.includes("\ufffd")) throw new Error("INVALID_TEXT");
    parentPort!.postMessage({ ok: true, text: joined });
  } finally {
    await parser.destroy();
  }
}

run().catch((error) => {
  const message = error instanceof Error ? error.message : "PARSER_FAILED";
  const code = /^[A-Z_]{1,64}$/.test(message) ? message : /password/i.test(message) ? "PASSWORD_REQUIRED" : "PARSER_FAILED";
  parentPort!.postMessage({ ok: false, code });
});
