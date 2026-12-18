import { resolve } from "node:path";

/** Assets and configuration may live inside a read-only application bundle. */
export function dataDir(root: string): string {
  return resolve(process.env.LOT_DATA_DIR || resolve(root, "data"));
}
