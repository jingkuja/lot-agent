import type { MemoryEntry, SessionMemoryBackend } from "@lot-agent/core";

const SESSION_TTL_MS = 20 * 60 * 1000;

/** Short-lived conversation state shared between requests to this server. */
export class LocalSessionBackend implements SessionMemoryBackend {
  private readonly sessions = new Map<string, { entries: MemoryEntry[]; expiresAt: number }>();

  async load(conversationId: string): Promise<MemoryEntry[]> {
    const session = this.sessions.get(conversationId);
    if (session && session.expiresAt > Date.now()) return structuredClone(session.entries);
    this.sessions.delete(conversationId);
    return [];
  }

  async save(conversationId: string, entries: MemoryEntry[]): Promise<void> {
    const now = Date.now();
    // Insertion order is expiry order because every save renews the same TTL.
    this.sessions.delete(conversationId);
    for (const [id, session] of this.sessions) {
      if (session.expiresAt > now) break;
      this.sessions.delete(id);
    }
    if (entries.length) this.sessions.set(conversationId, { entries: structuredClone(entries), expiresAt: now + SESSION_TTL_MS });
  }
}
