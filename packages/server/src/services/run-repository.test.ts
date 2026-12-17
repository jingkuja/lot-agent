import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { RunRepository } from "./run-repository.js";

it("shares a single deadline across pool acquisition, BEGIN and all journal statements", async () => {
  vi.useFakeTimers();
  try {
    const delay = () => new Promise<void>(resolve => setTimeout(resolve, 5));
    const timeouts: number[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("set_config")) timeouts.push(Number(params?.[0]));
      await delay();
      return { rows: [{ id: "conversation" }] };
    });
    const release = vi.fn();
    const pool = { connect: async () => { await delay(); return { query, release }; } };
    const repository = new RunRepository(pool as unknown as Pool);
    const begin = repository.begin("run", "conversation", "user", "source", "goal", Date.now() + 33);
    const rejected = expect(begin).rejects.toThrow("Journal deadline exceeded");
    await vi.advanceTimersByTimeAsync(33);
    await rejected;
    expect(timeouts).toEqual([23, 13, 3]);
    expect(release).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith(true);
    const count = query.mock.calls.length;
    await vi.runAllTimersAsync();
    expect(query).toHaveBeenCalledTimes(count);
    expect(query.mock.calls.some(([sql]) => /INSERT INTO agent_runs|COMMIT/.test(sql))).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
