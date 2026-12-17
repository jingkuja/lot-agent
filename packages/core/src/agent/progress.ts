import { createHash } from "node:crypto";

/** Order-independent JSON serialization, so {a,b} and {b,a} dedup the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

/** Compare whole rounds, including their evidence. Detect repeated sequences such as A,B,A,B as well as A,A. */
export class RoundProgress {
  private readonly rounds: string[] = [];

  constructor(private readonly limit: number) {}

  observe(observations: string[]): "continue" | "warn" | "stop" {
    const rounds = this.rounds;
    rounds.push(createHash("sha256").update(observations.join("\n")).digest("hex"));
    const end = rounds.length;
    let repeats = 1;
    for (let period = 1; period * 2 <= end; period++) {
      let matched = 0;
      while (matched + period < end && rounds[end - 1 - matched] === rounds[end - 1 - period - matched]) matched++;
      repeats = Math.max(repeats, 1 + Math.floor(matched / period));
      if (repeats >= this.limit) return "stop";
    }
    return repeats >= this.limit ? "stop" : repeats === this.limit - 1 ? "warn" : "continue";
  }
}
