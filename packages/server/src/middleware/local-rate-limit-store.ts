import type { RateLimitStore } from "./rate-limit.js";

interface Counter {
  hits: number;
  expiresAt?: number;
}

/** Fixed-window counters for the local server. Sweep idle buckets lazily, without a background timer. */
export class LocalRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, Counter>();
  private nextSweep = 0;

  private current(key: string, now: number): Counter | undefined {
    const counter = this.counters.get(key);
    if (counter?.expiresAt === undefined || counter.expiresAt > now) return counter;
    this.counters.delete(key);
    return undefined;
  }

  async incr(key: string): Promise<number> {
    const now = Date.now();
    if (now >= this.nextSweep) {
      this.nextSweep = now + 60_000;
      for (const id of this.counters.keys()) this.current(id, now);
    }
    const counter = this.current(key, now) ?? { hits: 0 };
    this.counters.set(key, counter);
    return ++counter.hits;
  }

  async pexpire(key: string, ms: number): Promise<number> {
    const now = Date.now();
    const counter = this.current(key, now);
    if (!counter) return 0;
    counter.expiresAt = now + ms;
    return 1;
  }

  async pttl(key: string): Promise<number> {
    const now = Date.now();
    const counter = this.current(key, now);
    if (!counter) return -2;
    return counter.expiresAt === undefined ? -1 : counter.expiresAt - now;
  }
}
