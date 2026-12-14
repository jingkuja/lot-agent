/** One stored API key entry normalized from DB JSONB (`apiKey` or legacy `api_key`). */
export interface RawApiKeyEntry {
  apiKey: string;
  name?: string;
  group?: string;
}

type WireEntry = { api_key?: unknown; apiKey?: unknown; name?: unknown; group?: unknown };

/** Normalizes one element of an `api_keys` JSONB array into RawApiKeyEntry. */
export function normalizeApiKeyEntries(raw: unknown): RawApiKeyEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RawApiKeyEntry[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      out.push({ apiKey: entry });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const e = entry as WireEntry;
    const apiKey = typeof e.apiKey === "string" ? e.apiKey : typeof e.api_key === "string" ? e.api_key : null;
    if (!apiKey) continue;
    const name = typeof e.name === "string" && e.name ? e.name : undefined;
    const group = typeof e.group === "string" && e.group ? e.group : undefined;
    out.push({ apiKey, ...(name ? { name } : {}), ...(group ? { group } : {}) });
  }
  return out;
}
