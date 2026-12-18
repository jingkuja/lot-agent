import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemoryEntry } from "@lot-agent/core";
import { LocalSessionBackend } from "./local-session-backend.js";

const entry: MemoryEntry = { key: "name", value: "Lin", tier: "session", createdAt: 1 };

afterEach(() => { vi.useRealTimers(); });

describe("LocalSessionBackend", () => {
  it("scopes snapshots to a conversation and deletes empty sessions", async () => {
    const backend = new LocalSessionBackend();
    await backend.save("one", [entry]);
    const loaded = await backend.load("one");
    loaded[0].value = "changed";
    expect(await backend.load("one")).toEqual([entry]);
    expect(await backend.load("two")).toEqual([]);
    await backend.save("one", []);
    expect(await backend.load("one")).toEqual([]);
  });

  it("renews the twenty minute window on save, and never on read", async () => {
    vi.useFakeTimers();
    const backend = new LocalSessionBackend();
    await backend.save("one", [entry]);
    await backend.save("two", [entry]);
    vi.advanceTimersByTime(10 * 60_000);
    await backend.save("one", [entry]);
    vi.advanceTimersByTime(10 * 60_000);
    expect(await backend.load("one")).toEqual([entry]);
    expect(await backend.load("two")).toEqual([]);
    vi.advanceTimersByTime(10 * 60_000);
    expect(await backend.load("one")).toEqual([]);
  });
});
