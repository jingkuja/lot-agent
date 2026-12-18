import type { SqliteDatabase } from "../db/sqlite.js";
import { expect, it, vi } from "vitest";
import { RunRepository } from "./run-repository.js";

it("shares a single deadline across queueing and all journal statements, including synchronous work", async () => {
  vi.useFakeTimers();
  try {
    const advance = () => vi.setSystemTime(Date.now() + 5);
    const query = vi.fn(async (_sql: string) => {
      advance();
      return { rows: [{ id: "conversation" }] };
    });
    const commit = vi.fn();
    const pool = {
      transaction: async (work: (client: { query: typeof query }) => Promise<void>) => {
        advance();
        await work({ query });
        commit();
      },
    };
    const repository = new RunRepository(pool as unknown as SqliteDatabase);
    const begin = repository.begin("run", "conversation", "user", "source", "goal", Date.now() + 18);
    await expect(begin).rejects.toThrow("Journal deadline exceeded");
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls.some(([sql]) => /INSERT INTO agent_runs/.test(sql))).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
