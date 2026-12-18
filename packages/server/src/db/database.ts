import { resolve } from "node:path";
import { SqliteDatabase } from "./sqlite.js";
import {
  DEFAULT_INSTALLED_AGENT_IDS,
  GENERAL_AGENT_ID,
  nextSortOrder,
  promotedSortOrder,
} from "../agents/install-order.js";
import { normalizeApiKeyEntries, type RawApiKeyEntry } from "./api-key-entry.js";
import { SecretBox, createSecretBox } from "../auth/secret-box.js";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations/index.js";

export interface Conversation {
  id: string;
  title: string;
  model: string | null;
  provider: string | null;
  system_prompt: string | null;
  agent_id: string;
  user_id: string;
  status: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  /** Last completed image/video generation URL when listed with includePreview. */
  preview_url?: string | null;
}

export interface StoredMessage {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  tool_call_id: string | null;
  token_count: number | null;
  model: string | null;
  latency_ms: number | null;
  status: string;
  metadata: Record<string, unknown>;
  created_at: string;
  /** Conversation-scoped, monotonically increasing order key. */
  seq: number;
}

export interface StoredToolCall {
  id: string;
  message_id: string;
  tool_call_id: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
  status: string;
  created_at: string;
}

export interface MessageRating {
  id: string;
  message_id: string;
  rating: number;
  feedback: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredTrace {
  id: string;
  conversation_id: string;
  model: string | null;
  provider: string | null;
  total_tokens: number;
  total_latency_ms: number | null;
  status: string;
  error_message: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface StoredSpan {
  id: string;
  trace_id: string;
  parent_span_id: string | null;
  name: string;
  status: string;
  attributes: Record<string, unknown>;
  events: unknown[];
  start_time: string;
  end_time: string | null;
  duration_ms: number | null;
}

export interface StoredTask {
  id: string;
  type: string;
  status: string;
  progress: number;
  stage: string | null;
  attempts: number;
  input: unknown;
  output: unknown | null;
  error: string | null;
  vendor_task_id: string | null;
  user_id: string;
  created_at: string;
  updated_at: string;
}

export interface StoredAsset {
  id: string;
  task_id: string | null;
  user_id: string;
  type: string;
  storage_key: string;
  url: string;
  mime: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  original_name: string | null;
  is_private?: boolean;
  created_at: string;
}

export interface StoredUsageLog {
  id: string;
  user_id: string;
  task_id: string | null;
  model_id: string;
  model_type: string;
  input_count: number;
  output_count: number;
  total_cost: number;
  created_at: string;
}

export interface StoredUser {
  id: string;
  email: string | null;
  name: string | null;
  created_at: string;
  external_user_id?: number | null;
  username?: string | null;
  api_key?: string | null;
  api_keys?: (RawApiKeyEntry | string)[] | null;
  managed_token_id?: number | null;
  managed_api_key?: string | null;
  credential_version?: number;
  managed_key_status?: string | null;
  managed_key_provisioned_at?: string | null;
}

export interface UserBalance {
  user_id: string;
  balance: number;
  daily_limit: number | null;
  monthly_limit: number | null;
  created_at: string;
  updated_at: string;
}

export interface DBConfig {
  path?: string;
}

function parseInteger(value: number | string, column: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`invalid ${column} returned by SQLite`);
  }
  return parsed;
}

export class DB {
  readonly pool: SqliteDatabase;
  private readonly secretBox: SecretBox;

  constructor(config: DBConfig = {}, secretBox: SecretBox = createSecretBox()) {
    const path = config.path ?? (process.env.VITEST ? ":memory:" : resolve(process.env.LOT_DATA_DIR || "data", "agent.db"));
    this.pool = new SqliteDatabase(path);
    this.secretBox = secretBox;
  }

  /** Only this repository returns these columns as structured objects. Other repositories decode their own schemas. */
  private async query<T = any>(sql: string, params?: unknown[]) {
    const result = await this.pool.query(sql, params);
    for (const row of result.rows ?? []) {
      for (const column of ["metadata", "api_keys", "tool_input", "attributes", "events", "input", "output"]) {
        if (typeof row[column] === "string") row[column] = JSON.parse(row[column]);
      }
      if (row.is_private != null) row.is_private = Boolean(row.is_private);
    }
    return { rows: result.rows as T[], rowCount: result.rowCount };
  }

  private openUserRow<T extends {
    external_user_id?: number | string | null;
    managed_token_id?: number | string | null;
    api_key?: string | null;
    api_keys?: unknown;
    managed_api_key?: string | null;
  }>(row: T): T {
    if (row.external_user_id != null) {
      row.external_user_id = parseInteger(row.external_user_id, "external_user_id") as T["external_user_id"];
    }
    if (row.managed_token_id != null) {
      row.managed_token_id = parseInteger(row.managed_token_id, "managed_token_id") as T["managed_token_id"];
    }
    if (row.api_key) {
      row.api_key = this.secretBox.open(row.api_key) as T["api_key"];
    }
    if (Array.isArray(row.api_keys)) {
      row.api_keys = normalizeApiKeyEntries(row.api_keys).map((e) => ({
        ...e,
        apiKey: this.secretBox.open(e.apiKey),
      })) as T["api_keys"];
    }
    if (row.managed_api_key) {
      row.managed_api_key = this.secretBox.open(row.managed_api_key) as T["managed_api_key"];
    }
    return row;
  }

  async migrate(): Promise<void> {
    await runMigrations(this.pool, migrations);
  }

  /** Only at startup, after obtaining exclusive database ownership and before accepting requests. */
  async recoverInterruptedRuns(): Promise<void> {
    await this.pool.transaction(async client => {
      await client.exec(`
        UPDATE agent_steps SET status=CASE WHEN effect='write' THEN 'unknown_outcome' ELSE 'failed' END, finished_at=now()
          WHERE status='running';
        UPDATE agent_runs SET finished_at=now(), status=CASE WHEN EXISTS (
          SELECT 1 FROM agent_steps s WHERE s.run_id=agent_runs.id AND s.status='unknown_outcome'
        ) THEN 'unknown_outcome' ELSE 'failed' END WHERE status='running';
        UPDATE conversations SET active_run_id=NULL, run_started_at=NULL WHERE active_run_id IS NOT NULL;
      `);
    });
  }

  async listConversationProjects(userId: string) {
    const { rows } = await this.query(
      "SELECT * FROM conversation_projects WHERE user_id = $1 ORDER BY created_at DESC, id DESC", [userId]);
    return rows;
  }

  async createConversationProject(id: string, userId: string, name: string) {
    const { rows } = await this.query(
      "INSERT INTO conversation_projects (id, user_id, name) VALUES ($1, $2, $3) RETURNING *", [id, userId, name]);
    return rows[0];
  }

  async ownsConversationProject(id: string, userId: string): Promise<boolean> {
    const { rows } = await this.query(
      "SELECT id FROM conversation_projects WHERE id = $1 AND user_id = $2", [id, userId]);
    return rows.length > 0;
  }

  async setConversationProject(id: string, userId: string, projectId: string | null) {
    const { rows } = await this.query(
      "UPDATE conversations SET project_id = $3 WHERE id = $1 AND user_id = $2 RETURNING *", [id, userId, projectId]);
    return rows[0];
  }

  // ── Conversations ──

  async createConversation(
    id: string,
    title: string,
    model?: string,
    provider?: string,
    agentId?: string,
    userId?: string,
    metadata?: Record<string, unknown>,
    projectId?: string | null
  ): Promise<Conversation> {
    const { rows } = await this.query(
      `INSERT INTO conversations (id, title, model, provider, agent_id, user_id, metadata, project_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [id, title, model ?? null, provider ?? null, agentId ?? "general", userId ?? "default", JSON.stringify(metadata ?? {}), projectId ?? null]
    );
    return rows[0];
  }

  async getConversationAgentId(id: string): Promise<string> {
    const { rows } = await this.query(
      "SELECT agent_id FROM conversations WHERE id = $1",
      [id]
    );
    return rows[0]?.agent_id ?? "general";
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const { rows } = await this.query(
      "SELECT * FROM conversations WHERE id = $1 AND channel IS NULL",
      [id]
    );
    return rows[0] ?? null;
  }

  async listConversations(
    userId?: string,
    opts?: { limit?: number; cursorId?: string; agentId?: string; includePreview?: boolean; projectId?: string }
  ): Promise<Conversation[]> {
    // Keyset pagination over (updated_at DESC, id DESC). Omitting `limit`
    // returns the full list (back-compat for non-paginated callers); the id
    // tiebreaker keeps the order stable across pages.
    const hasPaging = opts?.limit != null;
    const limit = Math.min(Math.max(Math.trunc(opts?.limit ?? 0), 1), 100);

    const params: unknown[] = [];
    // Historical external transcripts stay in storage, outside the local chat workspace.
    const where: string[] = ["status = 'active'", "channel IS NULL"];
    // Exclude empty shells (0-message conversations, e.g. a chat that was
    // created but whose first send never persisted, or seed rows). They render
    // identically to a brand-new chat, so surfacing one as the "latest"
    // conversation makes the workspace look like it always opens a new chat.
    where.push("EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id)");
    if (userId) {
      params.push(userId);
      where.push(`user_id = $${params.length}`);
    }
    if (opts?.projectId) {
      params.push(opts.projectId);
      where.push(`project_id = $${params.length}`);
    }
    if (opts?.agentId) {
      params.push(opts.agentId);
      where.push(`agent_id = $${params.length}`);
    }
    if (hasPaging && opts?.cursorId) {
      params.push(opts.cursorId);
      // The subquery reads the cursor row's exact stored timestamp, so the
      // cursor never loses precision the way a client-supplied timestamp would.
      // A deleted cursor row yields NULL → an empty page (self-heals on refresh).
      where.push(
        `(updated_at, id) < (SELECT updated_at, id FROM conversations WHERE channel IS NULL AND id = $${params.length} ${userId ? " AND user_id = $1" : ""})`
      );
    }

    const previewSelect = opts?.includePreview
      ? `, (
           SELECT m.metadata->'assets'->0->>'url'
           FROM messages m
           WHERE m.conversation_id = conversations.id
             AND COALESCE(m.metadata->>'kind', '') = 'generation'
             AND COALESCE(m.metadata->>'mediaType', 'image') = CASE WHEN conversations.agent_id = 'video' THEN 'video' ELSE 'image' END
             AND COALESCE(m.metadata->>'status', m.status) = 'completed'
           ORDER BY m.seq DESC NULLS LAST, m.created_at DESC
           LIMIT 1
         ) AS preview_url`
      : "";

    let sql = `SELECT conversations.*${previewSelect} FROM conversations WHERE ${where.join(
      " AND "
    )} ORDER BY updated_at DESC, id DESC`;
    if (hasPaging) {
      params.push(limit);
      sql += ` LIMIT $${params.length}`;
    }

    const { rows } = await this.query(sql, params);
    return rows;
  }

  async deleteConversation(id: string): Promise<boolean> {
    const { rowCount } = await this.query(
      "UPDATE conversations SET status = 'deleted' WHERE id = $1",
      [id]
    );
    return (rowCount ?? 0) > 0;
  }

  /** Shallow-merge keys into a conversation's metadata. */
  async mergeConversationMetadata(
    id: string,
    patch: Record<string, unknown>,
    runId?: string,
  ): Promise<void> {
    const { rowCount } = await this.query(
      "UPDATE conversations SET metadata = merge_metadata(metadata, $1) WHERE id = $2 AND ($3 IS NULL OR active_run_id=$3)",
      [JSON.stringify(patch), id, runId]
    );
    if (runId && !rowCount) throw new Error("Conversation run no longer owns the execution lease");
  }

  async updateConversationTitle(id: string, title: string): Promise<void> {
    await this.query(
      "UPDATE conversations SET title = $1 WHERE id = $2",
      [title, id]
    );
  }

  async setConversationModel(id: string, modelId: string, providerId?: string): Promise<void> {
    await this.query(
      "UPDATE conversations SET model = $1, provider = $3 WHERE id = $2",
      [modelId, id, providerId ?? null]
    );
  }

  /** A concurrent sender loses the claim immediately. An expired heartbeat permits takeover. */
  async claimConversationRun(
    conversationId: string,
    runId: string,
    staleMs: number
  ): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE conversations
       SET active_run_id = $2, run_started_at = now()
       WHERE id = $1
         AND (active_run_id IS NULL OR unixepoch(run_started_at, 'subsec') * 1000 < unixepoch('subsec') * 1000 - $3)`,
      [conversationId, runId, staleMs]
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Fencing release: only clears the lease when it still belongs to `runId`.
   * Without this check, a holder that hung long enough for its lease to go
   * stale — and get reclaimed by a newer run — would clobber that newer run's
   * ownership when it finally reaches its own (late) release.
   */
  async releaseConversationRun(conversationId: string, runId: string): Promise<void> {
    await this.query(
      `UPDATE conversations SET active_run_id = NULL, run_started_at = NULL
       WHERE id = $1 AND active_run_id = $2`,
      [conversationId, runId]
    );
  }

  async renewConversationRun(conversationId: string, runId: string): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE conversations SET run_started_at=now() WHERE id=$1 AND active_run_id=$2`, [conversationId, runId]);
    return (rowCount ?? 0) > 0;
  }

  // ── Messages ──

  async addMessage(
    id: string,
    conversationId: string,
    role: string,
    content: string,
    options: {
      runId?: string;
      toolCallId?: string;
      tokenCount?: number;
      model?: string;
      latencyMs?: number;
      metadata?: Record<string, unknown>;
      /** Apply a hold or withdrawal atomically with its originating user message. */
      mediaHold?: object | null;
      /** Row status; generation messages are born 'generating' so no separate
       * status write (and its race window) is needed after insert. */
      status?: string;
    } = {}
  ): Promise<void> {
    await this.pool.transaction(async client => {
      const { rows } = await client.query(
        `UPDATE conversations SET next_seq=next_seq+1,
          metadata=CASE WHEN $3 IS NULL THEN metadata WHEN $3='null' THEN json_remove(metadata,'$.mediaHold')
            ELSE json_set(metadata,'$.mediaHold',json($3)) END
          WHERE id=$1 AND ($2 IS NULL OR active_run_id=$2) RETURNING next_seq`,
        [conversationId, options.runId, role === "user" ? JSON.stringify(options.mediaHold) : null],
      );
      if (!rows.length) {
        if (options.runId) throw new Error("Conversation execution lease lost before message persistence");
        return;
      }
      await client.query(
        `INSERT INTO messages (id, conversation_id, role, content, tool_call_id, token_count, model, latency_ms, metadata, status, seq)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [id, conversationId, role, content, options.toolCallId, options.tokenCount, options.model, options.latencyMs,
          JSON.stringify(options.metadata ?? {}), options.status ?? "completed", rows[0].next_seq],
      );
    });
  }

  /**
   * Patch a generation message's status + metadata (used by the worker).
   * The update is scoped to the owning conversation AND user: a message id
   * alone is client-forgeable job input, so an id pointing at another user's
   * message must update zero rows.
   */
  async updateMessageGeneration(
    messageId: string,
    patch: { status: string; metadata: Record<string, unknown> },
    owner: { conversationId: string; userId: string }
  ): Promise<void> {
    // `m.status = 'generating'` makes the transition one-way: once a worker
    // has written completed/failed/cancelled, a slower writer (e.g. the
    // route's post-enqueue taskId write racing a cache-hit completion) can't
    // drag the message back to 'generating' and drop its assets. The image
    // submission receipt survives worker updates and later download retries.
    await this.pool.transaction(async client => {
      const current = await this.getGenerationMessage(messageId, owner.conversationId, owner.userId);
      if (current?.status !== "generating") return;
      const metadata = { ...patch.metadata };
      for (const name of ["chatGeneration", "chatSubmissionKey", "submissionTaskId", "providerId", "requestId", "userMessageId", "imageInput"]) {
        if (Object.hasOwn(current.metadata, name)) metadata[name] = current.metadata[name];
      }
      if (current.metadata.requestId) metadata.submissionTaskId ??= patch.metadata.taskId;
      await client.query("UPDATE messages SET status=?,metadata=? WHERE id=? AND conversation_id=? AND status='generating'",
        [patch.status, JSON.stringify(metadata), messageId, owner.conversationId]);
    });
  }

  /**
   * Flip a generation message to 'cancelled' without touching the rest of its
   * metadata (prompt/settings keep rendering the card). Same ownership scope
   * and one-way guard as updateMessageGeneration.
   */
  async markMessageGenerationCancelled(
    messageId: string,
    owner: { conversationId: string; userId: string }
  ): Promise<void> {
    await this.query(
      `UPDATE messages AS m
       SET status = 'cancelled', metadata = json_set(m.metadata, '$.status','cancelled')
       FROM conversations c
       WHERE m.id = $1
         AND m.conversation_id = $2
         AND c.id = m.conversation_id
         AND c.user_id = $3
         AND m.status = 'generating'`,
      [messageId, owner.conversationId, owner.userId]
    );
  }

  /**
   * Flip a generation message to 'failed' with an error, merging into (not
   * replacing) the existing metadata so the card's kind/mediaType/prompt keep
   * rendering and the error shows on hover. Same ownership scope and one-way
   * ('generating' only) guard as markMessageGenerationCancelled. Used by the
   * stale-task reaper when a job is never claimed by a worker.
   */
  async markMessageGenerationFailed(
    messageId: string,
    error: string,
    owner: { conversationId: string; userId: string }
  ): Promise<void> {
    await this.query(
      `UPDATE messages AS m
       SET status = 'failed',
           metadata = json_set(m.metadata,'$.status','failed','$.error',$4)
       FROM conversations c
       WHERE m.id = $1
         AND m.conversation_id = $2
         AND c.id = m.conversation_id
         AND c.user_id = $3
         AND m.status = 'generating'`,
      [messageId, owner.conversationId, owner.userId, error]
    );
  }

  /**
   * Read a generation message's status + parsed metadata, scoped to its owner.
   * Used by the download-retry route to recover the persisted `sourceUrl`
   * (and settings) of a generation left in 'download_failed'. Returns null if
   * the message doesn't exist or isn't owned by `userId`.
   */
  async getGenerationMessage(
    messageId: string,
    conversationId: string,
    userId: string
  ): Promise<{ status: string; model?: string; metadata: Record<string, unknown> } | null> {
    const { rows } = await this.query(
      `SELECT m.status, m.model, m.metadata
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = $1 AND m.conversation_id = $2 AND c.user_id = $3`,
      [messageId, conversationId, userId]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    const metadata =
      typeof r.metadata === "string" ? JSON.parse(r.metadata) : (r.metadata ?? {});
    return { status: r.status, ...(r.model ? { model: r.model } : {}), metadata };
  }

  /**
   * Change a generation message's metadata under a row lock, for edits that depend on what is there now (an image
   * redo claiming the set, a worker putting redone images in place). `update` returns null to leave the row as it is.
   * The message status column is never touched.
   */
  async updateGenerationMetadata(
    messageId: string,
    owner: { conversationId: string; userId: string },
    update: (metadata: Record<string, unknown>) => Record<string, unknown> | null
  ): Promise<boolean> {
    return this.pool.transaction(async client => {
      const current = await this.getGenerationMessage(messageId, owner.conversationId, owner.userId);
      const next = current && update(current.metadata);
      if (!next) return false;
      await client.query("UPDATE messages SET metadata = ? WHERE id = ?", [JSON.stringify(next), messageId]);
      return true;
    });
  }

  /** Add one composed picture to a finished generation message; the append is atomic, so two requests keep both. */
  async appendGenerationComposite(
    messageId: string,
    composite: { url: string; mime: string; layout: string; gap: boolean },
    owner: { conversationId: string; userId: string }
  ): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE messages AS m
       SET metadata = json_insert(m.metadata, '$.composites[#]', json($1))
       FROM conversations c
       WHERE m.id = $2
         AND m.conversation_id = $3
         AND c.id = m.conversation_id
         AND c.user_id = $4
         AND m.metadata->>'status' = 'completed'
         AND COALESCE(m.metadata->'redo'->>'status', '') <> 'running'`,
      [JSON.stringify(composite), messageId, owner.conversationId, owner.userId]
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Reopen a 'download_failed' generation message for a download-only retry:
   * flip it back to 'generating' so the retry worker's finalize (guarded on
   * 'generating') can land 'completed'. Guarded on the current status being
   * exactly 'download_failed' so a double-click / concurrent retry only ever
   * enqueues one job. Returns whether the transition happened.
   */
  async resetGenerationForRedownload(
    messageId: string,
    owner: { conversationId: string; userId: string }
  ): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE messages AS m
       SET status = 'generating',
           metadata = json_set(m.metadata, '$.status','generating')
       FROM conversations c
       WHERE m.id = $1
         AND m.conversation_id = $2
         AND c.id = m.conversation_id
         AND c.user_id = $3
         AND m.status = 'download_failed'`,
      [messageId, owner.conversationId, owner.userId]
    );
    return (rowCount ?? 0) > 0;
  }

  async getImageSubmission(conversationId: string, requestId: string): Promise<StoredMessage | null> {
    const { rows } = await this.query(
      `SELECT * FROM messages WHERE conversation_id = $1 AND role = 'assistant'
        AND metadata->>'kind' = 'generation' AND metadata->>'mediaType' = 'image'
        AND metadata->>'requestId' = $2 LIMIT 1`,
      [conversationId, requestId],
    );
    return rows[0] ?? null;
  }

  async getMessages(conversationId: string): Promise<StoredMessage[]> {
    return (await this.query<StoredMessage>("SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq", [conversationId])).rows;
  }

  async getToolCallsForConversation(conversationId: string): Promise<Map<string, StoredToolCall[]>> {
    const { rows } = await this.query(
      `SELECT tc.* FROM message_tool_calls tc
       JOIN messages m ON m.id = tc.message_id
       WHERE m.conversation_id = $1
       ORDER BY tc.created_at ASC`,
      [conversationId]
    );
    const map = new Map<string, StoredToolCall[]>();
    for (const row of rows) {
      const list = map.get(row.message_id) ?? [];
      list.push(row);
      map.set(row.message_id, list);
    }
    return map;
  }

  /** Regeneration may replace only the latest user turn, never replay a submitted action. */
  async regenerationSource(conversationId: string, runId: string, userId: string, sourceId: string) {
    const { rows } = await this.query<Pick<StoredMessage, "content" | "metadata">>(
      `SELECT m.content, m.metadata FROM messages m JOIN conversations c ON c.id=m.conversation_id
       WHERE c.id=$1 AND c.active_run_id=$2 AND c.user_id=$3 AND m.id=$4 AND m.role='user'
         AND NOT EXISTS (SELECT 1 FROM messages later WHERE later.conversation_id=c.id AND later.seq>m.seq
           AND (later.role='user' OR later.metadata->>'kind'='generation' OR later.metadata->>'chatGeneration'=1))
         AND NOT EXISTS (SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
           WHERE r.conversation_id=c.id AND r.source_message_id=m.id AND s.effect='write'
           AND s.status IN ('running','succeeded','unknown_outcome'))`,
      [conversationId, runId, userId, sourceId],
    );
    return rows[0];
  }

  /** Keep the source ID stable. Publish the replacement and retire the old reply together. */
  async retireRegeneratedTurn(conversationId: string, runId: string, sourceId: string) {
    await this.pool.transaction(async client => {
      const { rows } = await client.query(
        `SELECT src.seq FROM conversations c JOIN messages src ON src.conversation_id=c.id
         WHERE c.id=$1 AND c.active_run_id=$2 AND src.id=$3 AND src.role='user'
           AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.seq>src.seq AND m.role='user')
           AND NOT EXISTS (SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
             WHERE r.conversation_id=c.id AND r.source_message_id=src.id AND r.id<>$2 AND s.effect='write'
               AND s.status IN ('running','succeeded','unknown_outcome'))`,
        [conversationId, runId, sourceId],
      );
      if (!rows.length) throw new Error("The original turn has changed. Refresh the conversation.");
      const args = [conversationId, rows[0].seq, runId];
      await client.query(`DELETE FROM messages WHERE conversation_id=? AND seq>? AND role IN ('assistant','tool')
        AND metadata->>'replacementRunId' IS NOT ? AND metadata->>'kind' IS NOT 'generation' AND metadata->>'chatGeneration' IS NOT 1`, args);
      const { rowCount } = await client.query(`UPDATE messages SET metadata=json_remove(metadata,'$.replacementRunId')
        WHERE conversation_id=? AND seq>? AND metadata->>'replacementRunId'=?`, args);
      if (!rowCount) throw new Error("The original turn has changed. Refresh the conversation.");
      await client.query("UPDATE conversations SET metadata=json_remove(metadata,'$.contextSummary') WHERE id=?", [conversationId]);
    });
  }

  /**
   * Delete the given message and all messages after it (by seq), scoped to
   * `conversationId`. The boundary subquery is ALSO scoped to
   * `conversationId` — otherwise a `messageId` from a different conversation
   * would smuggle in that conversation's seq as the deletion boundary
   * (deleting the caller's own messages based on someone else's message
   * ordering). Uses `seq` rather than `created_at` (report #20) since seq is
   * the stable, gap-free-per-conversation order key; created_at ties within
   * the same conversation are exactly what seq exists to disambiguate.
   * Returns whether the boundary message was deleted, or paid_generation if
   * replaying that part of the conversation could submit another paid request.
   */
  async deleteMessagesFromAndAfter(conversationId: string, messageId: string): Promise<boolean | "paid_generation" | "write_operation"> {
    return this.pool.transaction(async client => {
      const source = await client.query("SELECT seq FROM messages WHERE id = $2 AND conversation_id = $1 AND role='user'", [conversationId, messageId]);
      if (!source.rows.length) return false;
      const args = [conversationId, source.rows[0].seq];
      const blocked = await client.query(`SELECT 1 FROM messages WHERE conversation_id=? AND seq>=?
        AND (metadata->>'kind'='generation' OR metadata->>'chatGeneration'=1) LIMIT 1`, args);
      if (blocked.rowCount) return "paid_generation";
      const writes = await client.query(`SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
        WHERE r.conversation_id=? AND r.source_message_id=? AND s.effect='write'
          AND s.status IN ('running','succeeded','unknown_outcome') LIMIT 1`, [conversationId, messageId]);
      if (writes.rowCount) return "write_operation";
      if ((await client.query("SELECT 1 FROM messages WHERE conversation_id=? AND seq>? AND role='user' LIMIT 1", args)).rowCount) return false;
      await client.query("DELETE FROM messages WHERE conversation_id=? AND seq>=?", args);
      await client.query(`UPDATE conversations SET metadata=json_remove(CASE WHEN metadata->>'$.mediaHold.sourceMessageId'=?
        THEN json_remove(metadata,'$.mediaHold') ELSE metadata END,'$.contextSummary') WHERE id=?`, [messageId, conversationId]);
      return true;
    });
  }

  async getRatingsForConversation(conversationId: string): Promise<Map<string, number>> {
    const { rows } = await this.query(
      `SELECT mr.message_id, mr.rating
       FROM message_ratings mr
       JOIN messages m ON m.id = mr.message_id
       WHERE m.conversation_id = $1`,
      [conversationId]
    );
    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.message_id, row.rating);
    }
    return map;
  }

  // ── Tool Calls ──

  async addToolCall(
    messageId: string,
    toolCallId: string,
    toolName: string,
    toolInput: unknown
  ): Promise<void> {
    await this.query(
      `INSERT INTO message_tool_calls (message_id, tool_call_id, tool_name, tool_input)
       VALUES ($1, $2, $3, $4)`,
      [messageId, toolCallId, toolName, JSON.stringify(toolInput)]
    );
  }

  async getToolCalls(messageId: string): Promise<StoredToolCall[]> {
    const { rows } = await this.query(
      "SELECT * FROM message_tool_calls WHERE message_id = $1 ORDER BY created_at",
      [messageId]
    );
    return rows;
  }

  /**
   * Resolve a message's ownership chain (message → conversation → user).
   * Returns null for an unknown message; used by routes to collapse
   * cross-user access to 404.
   */
  async getMessageOwner(
    messageId: string
  ): Promise<{ conversationId: string; userId: string | null } | null> {
    const { rows } = await this.query(
      `SELECT m.conversation_id, c.user_id
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = $1`,
      [messageId]
    );
    if (!rows[0]) return null;
    return { conversationId: rows[0].conversation_id, userId: rows[0].user_id ?? null };
  }

  // ── Ratings ──

  async setRating(
    messageId: string,
    rating: number,
    feedback?: string
  ): Promise<MessageRating> {
    const { rows } = await this.query(
      `INSERT INTO message_ratings (message_id, rating, feedback)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id) DO UPDATE SET rating = $2, feedback = $3, updated_at = now()
       RETURNING *`,
      [messageId, rating, feedback ?? null]
    );
    return rows[0];
  }

  async getRating(messageId: string): Promise<MessageRating | null> {
    const { rows } = await this.query(
      "SELECT * FROM message_ratings WHERE message_id = $1",
      [messageId]
    );
    return rows[0] ?? null;
  }

  async removeRating(messageId: string): Promise<boolean> {
    const { rowCount } = await this.query(
      "DELETE FROM message_ratings WHERE message_id = $1",
      [messageId]
    );
    return (rowCount ?? 0) > 0;
  }

  // ── Traces ──

  async addTrace(trace: {
    id: string;
    conversation_id: string;
    model?: string;
    provider?: string;
    total_tokens: number;
    total_latency_ms?: number;
    status: string;
    error_message?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.query(
      `INSERT INTO traces (id, conversation_id, model, provider, total_tokens, total_latency_ms, status, error_message, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        trace.id,
        trace.conversation_id,
        trace.model ?? null,
        trace.provider ?? null,
        trace.total_tokens,
        trace.total_latency_ms ?? null,
        trace.status,
        trace.error_message ?? null,
        JSON.stringify(trace.metadata ?? {}),
      ]
    );
  }

  async getTraces(conversationId?: string): Promise<StoredTrace[]> {
    if (conversationId) {
      const { rows } = await this.query(
        "SELECT * FROM traces WHERE conversation_id = $1 ORDER BY created_at DESC",
        [conversationId]
      );
      return rows;
    }
    const { rows } = await this.query(
      "SELECT * FROM traces ORDER BY created_at DESC LIMIT 50"
    );
    return rows;
  }

  async getTrace(traceId: string): Promise<StoredTrace | null> {
    const { rows } = await this.query(
      "SELECT * FROM traces WHERE id = $1",
      [traceId]
    );
    return rows[0] ?? null;
  }

  // ── Spans ──

  async addSpan(span: {
    id: string;
    trace_id: string;
    parent_span_id?: string;
    name: string;
    status: string;
    attributes?: Record<string, unknown>;
    events?: unknown[];
    start_time: string;
    end_time?: string;
  }): Promise<void> {
    await this.query(
      `INSERT INTO spans (id, trace_id, parent_span_id, name, status, attributes, events, start_time, end_time)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        span.id,
        span.trace_id,
        span.parent_span_id ?? null,
        span.name,
        span.status,
        JSON.stringify(span.attributes ?? {}),
        JSON.stringify(span.events ?? []),
        span.start_time,
        span.end_time ?? null,
      ]
    );
  }

  async getSpans(traceId: string): Promise<StoredSpan[]> {
    const { rows } = await this.query(
      "SELECT * FROM spans WHERE trace_id = $1 ORDER BY start_time ASC",
      [traceId]
    );
    return rows;
  }

  // ── Assets ──

  async getOwnedImageShare(storageKey: string, userId: string): Promise<{ token: string | null } | null> {
    const { rows } = await this.query(
      `SELECT share_token AS token FROM assets WHERE storage_key = $1 AND user_id = $2
       AND (material_purpose = 'output' OR share_token IS NOT NULL OR EXISTS(
         SELECT 1 FROM generation_asset_references r WHERE r.asset_id = assets.id AND r.role = 'output'))
       AND ((type = 'image' AND mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')) OR (type = 'video' AND mime = 'video/mp4'))`,
      [storageKey, userId]
    );
    return rows[0] ?? null;
  }

  async createImageShare(storageKey: string, userId: string, token: string, title: string): Promise<{ token: string; title: string; url: string } | null> {
    const { rows } = await this.query(
      `UPDATE assets SET share_token = COALESCE(share_token, $3), share_title = $4
       WHERE storage_key = $1 AND user_id = $2
         AND (material_purpose = 'output' OR share_token IS NOT NULL OR EXISTS(
           SELECT 1 FROM generation_asset_references r WHERE r.asset_id = assets.id AND r.role = 'output'))
         AND ((type = 'image' AND mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')) OR (type = 'video' AND mime = 'video/mp4'))
       RETURNING share_token AS token, share_title AS title, url`,
      [storageKey, userId, token, title]
    );
    return rows[0] ?? null;
  }

  async getSharedImage(token: string): Promise<{ title: string; url: string; mime: string } | null> {
    const { rows } = await this.query(
      `SELECT share_title AS title, url, mime FROM assets WHERE share_token = $1
       AND ((type = 'image' AND mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')) OR (type = 'video' AND mime = 'video/mp4'))`,
      [token]
    );
    return rows[0] ?? null;
  }

  async revokeImageShare(token: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.query(
      "UPDATE assets SET share_token = NULL, share_title = NULL WHERE share_token = $1 AND user_id = $2",
      [token, userId]
    );
    return (rowCount ?? 0) > 0;
  }

  async createAsset(a: {
    id: string;
    taskId?: string | null;
    userId: string;
    type: string;
    storageKey: string;
    url: string;
    mime: string;
    sizeBytes: number;
    width?: number | null;
    height?: number | null;
    durationSec?: number | null;
    originalName?: string | null;
    isPrivate?: boolean;
    idempotent?: boolean;
    materialPurpose?: "output" | "dependency" | "version";
  }): Promise<void> {
    await this.query(
      `INSERT INTO assets (id, task_id, user_id, type, storage_key, url, mime, size_bytes, width, height, duration_sec,
         original_name, is_private, material_purpose)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)${a.idempotent ? " ON CONFLICT (id) DO NOTHING" : ""}`,
      [
        a.id,
        a.taskId ?? null,
        a.userId,
        a.type,
        a.storageKey,
        a.url,
        a.mime,
        a.sizeBytes,
        a.width ?? null,
        a.height ?? null,
        a.durationSec ?? null,
        a.originalName ?? null,
        a.isPrivate ?? false,
        a.materialPurpose ?? "output",
      ]
    );
  }

  async getAsset(id: string): Promise<StoredAsset | null> {
    const { rows } = await this.query(
      "SELECT * FROM assets WHERE id = $1",
      [id]
    );
    return rows[0] ?? null;
  }

  /** The rows of `ids` that exist, in one query; ids must be UUIDs. */
  async getAssets(ids: string[]): Promise<StoredAsset[]> {
    if (!ids.length) return [];
    return (await this.query("SELECT * FROM assets WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)])).rows;
  }

  async getUploadByStorageKey(key: string): Promise<StoredAsset | null> {
    const { rows } = await this.query("SELECT * FROM assets WHERE type='upload' AND storage_key=$1", [key]);
    return rows[0] ?? null;
  }

  /** A generated file (not an upload) by its storage key, for the /static/assets access check. */
  async getGeneratedByStorageKey(key: string): Promise<StoredAsset | null> {
    const { rows } = await this.query("SELECT * FROM assets WHERE type<>'upload' AND storage_key=$1 ORDER BY is_private DESC LIMIT 1", [key]);
    return rows[0] ?? null;
  }

  async listUserUploads(userId: string): Promise<StoredAsset[]> {
    const { rows } = await this.query(
      "SELECT * FROM assets WHERE user_id = $1 AND type = 'upload' ORDER BY created_at DESC, id DESC",
      [userId]
    );
    return rows;
  }

  async listUserGeneratedImages(
    userId: string,
    opts?: { before?: string; beforeId?: string; limit?: number },
  ): Promise<Array<StoredAsset & { cursor_time: string }>> {
    const limit = Math.min(100, Math.max(1, opts?.limit ?? 30));
    const { rows } = await this.query(
      `SELECT a.*, a.created_at AS cursor_time
       FROM assets a
       WHERE a.user_id = $1 AND a.type = 'image'
         AND (a.material_purpose = 'output' OR a.share_token IS NOT NULL
           OR EXISTS (SELECT 1 FROM generation_asset_references r WHERE r.asset_id = a.id AND r.role = 'output'))
         AND ($2 IS NULL OR (a.created_at, a.id) < ($2, COALESCE($3, '00000000-0000-0000-0000-000000000000')))
       ORDER BY a.created_at DESC, a.id DESC LIMIT $4`,
      [userId, opts?.before ?? null, opts?.beforeId ?? null, limit],
    );
    return rows;
  }

  async deleteUserUpload(id: string, userId: string): Promise<StoredAsset | null> {
    const { rows } = await this.query(
      "DELETE FROM assets WHERE id = $1 AND user_id = $2 AND type = 'upload' RETURNING *",
      [id, userId]
    );
    return rows[0] ?? null;
  }

  // ── Users ──

  async getUserById(id: string): Promise<StoredUser | null> {
    const { rows } = await this.query(
      "SELECT * FROM users WHERE id = $1",
      [id]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async upsertUserByExternalId(args: {
    externalUserId: number;
    username: string;
    apiKeys: RawApiKeyEntry[];
  }): Promise<StoredUser> {
    const activePlain = args.apiKeys[0]?.apiKey ?? null;
    const active = activePlain ? this.secretBox.seal(activePlain) : null;
    const sealedKeys = args.apiKeys.map((k) => ({ ...k, apiKey: this.secretBox.seal(k.apiKey) }));
    const { rows } = await this.query(
      `INSERT INTO users (external_user_id, username, name, api_key, api_keys, email)
         VALUES ($1, $2, $2, $3, $4, $5)
       ON CONFLICT (external_user_id)
         DO UPDATE SET username = $2, api_key = $3, api_keys = $4
       RETURNING *`,
      [args.externalUserId, args.username, active, JSON.stringify(sealedKeys), `${args.username}@localhost`]
    );
    return this.openUserRow(rows[0]);
  }

  async getUserApiKey(userId: string, managedOnly = false): Promise<string | null> {
    const { rows } = await this.query(
      "SELECT managed_api_key, api_key FROM users WHERE id = $1",
      [userId]
    );
    const raw = rows[0]?.managed_api_key ?? (managedOnly ? null : rows[0]?.api_key) ?? null;
    return raw ? this.secretBox.open(raw) : null;
  }

  async getUserApiKeys(userId: string): Promise<RawApiKeyEntry[]> {
    const { rows } = await this.query(
      "SELECT api_keys FROM users WHERE id = $1",
      [userId]
    );
    return normalizeApiKeyEntries(rows[0]?.api_keys).map((e) => ({
      ...e,
      apiKey: this.secretBox.open(e.apiKey),
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  // ── Usage Logs ──

  async writeUsageLog(u: {
    userId: string;
    taskId?: string | null;
    modelId: string;
    modelType: string;
    inputCount: number;
    outputCount: number;
    totalCost: number;
    idempotencyKey?: string;
  }): Promise<void> {
    if (u.idempotencyKey) {
      await this.query(`INSERT INTO usage_logs (user_id,task_id,model_id,model_type,input_count,output_count,total_cost,idempotency_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (user_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [u.userId, u.taskId ?? null, u.modelId, u.modelType, u.inputCount, u.outputCount, u.totalCost, u.idempotencyKey]);
      return;
    }
    await this.query(
      `INSERT INTO usage_logs (user_id, task_id, model_id, model_type, input_count, output_count, total_cost)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        u.userId,
        u.taskId ?? null,
        u.modelId,
        u.modelType,
        u.inputCount,
        u.outputCount,
        u.totalCost,
      ]
    );
  }

  async getUsageLogs(userId: string, limit = 100): Promise<StoredUsageLog[]> {
    const { rows } = await this.query(
      `SELECT id, user_id, task_id, model_id, model_type, input_count, output_count,
              total_cost AS total_cost, created_at
       FROM usage_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, limit]
    );
    return rows.map((r) => ({
      ...r,
      total_cost: Number(r.total_cost),
    }));
  }

  async getUsageSummary(
    userId: string,
    by: "model_type" | "model" | "day"
  ): Promise<Array<{ key: string; total_cost: number; count: number }>> {
    let groupExpr: string;
    let keyExpr: string;
    if (by === "model_type") {
      groupExpr = "model_type";
      keyExpr = "model_type";
    } else if (by === "model") {
      groupExpr = "model_id";
      keyExpr = "model_id";
    } else {
      groupExpr = "date(created_at)";
      keyExpr = "date(created_at)";
    }
    const { rows } = await this.query(
      `SELECT ${keyExpr} AS key, COALESCE(SUM(total_cost), 0) AS total_cost, COUNT(*) AS count
       FROM usage_logs WHERE user_id = $1 GROUP BY ${groupExpr} ORDER BY total_cost DESC`,
      [userId]
    );
    return rows.map((r) => ({
      key: String(r.key),
      total_cost: Number(r.total_cost),
      count: Number(r.count),
    }));
  }

  async ensureUserBalance(userId: string): Promise<UserBalance> {
    const { rows } = await this.query(
      `INSERT INTO user_balance (user_id) VALUES ($1)
       ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [userId]
    );
    const r = rows[0];
    return {
      user_id: r.user_id,
      balance: Number(r.balance),
      daily_limit: r.daily_limit != null ? Number(r.daily_limit) : null,
      monthly_limit: r.monthly_limit != null ? Number(r.monthly_limit) : null,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  async getDailySpend(userId: string): Promise<number> {
    const { rows } = await this.query(
      `SELECT COALESCE(SUM(total_cost), 0) AS total
       FROM usage_logs WHERE user_id = $1 AND created_at >= date('now')`,
      [userId]
    );
    return Number(rows[0].total);
  }

  async getMonthlySpend(userId: string): Promise<number> {
    const { rows } = await this.query(
      `SELECT COALESCE(SUM(total_cost), 0) AS total
       FROM usage_logs WHERE user_id = $1 AND created_at >= date('now', 'start of month')`,
      [userId]
    );
    return Number(rows[0].total);
  }

  async getTotalSpend(userId: string): Promise<number> {
    const { rows } = await this.query(
      `SELECT COALESCE(SUM(total_cost), 0) AS total
       FROM usage_logs WHERE user_id = $1`,
      [userId]
    );
    return Number(rows[0].total);
  }

  // ── User agents (Agent 中心) ──

  async getUserAgents(userId: string): Promise<Map<string, number>> {
    const read = async () =>
      (
        await this.query(
          `SELECT agent_id, sort_order FROM user_agents
           WHERE user_id = $1 ORDER BY sort_order ASC`,
          [userId]
        )
      ).rows;

    let rows = await read();
    if (rows.length === 0) {
      // 懒播种默认安装集(image/video/ppt),sort_order 按数组下标。
      for (let i = 0; i < DEFAULT_INSTALLED_AGENT_IDS.length; i++) {
        await this.query(
          `INSERT INTO user_agents (user_id, agent_id, sort_order) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, agent_id) DO NOTHING`,
          [userId, DEFAULT_INSTALLED_AGENT_IDS[i], i]
        );
      }
      rows = await read();
    }
    return new Map(rows.map((r) => [r.agent_id as string, Number(r.sort_order)]));
  }

  async installUserAgent(userId: string, agentId: string): Promise<void> {
    const { rows } = await this.query(
      `SELECT sort_order FROM user_agents WHERE user_id = $1`,
      [userId]
    );
    const order = nextSortOrder(rows.map((r) => Number(r.sort_order)));
    await this.query(
      `INSERT INTO user_agents (user_id, agent_id, sort_order) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, agent_id) DO NOTHING`,
      [userId, agentId, order]
    );
  }

  async promoteUserAgent(userId: string, agentId: string): Promise<void> {
    const { rows } = await this.query(
      `SELECT sort_order FROM user_agents WHERE user_id = $1 AND agent_id <> $2`,
      [userId, GENERAL_AGENT_ID]
    );
    const order = promotedSortOrder(rows.map((r) => Number(r.sort_order)));
    await this.query(
      `UPDATE user_agents SET sort_order = $3 WHERE user_id = $1 AND agent_id = $2`,
      [userId, agentId, order]
    );
  }

  async isUserAgentInstalled(userId: string, agentId: string): Promise<boolean> {
    const { rows } = await this.query(
      `SELECT 1 FROM user_agents WHERE user_id = $1 AND agent_id = $2`,
      [userId, agentId]
    );
    return rows.length > 0;
  }

  // ── Tasks ──

  /** Keep the task and its visible receipt together under the current chat lease. */
  async createChatGeneration(input: {
    approval?: { sourceMessageId: string; count: number };
    taskId: string; messageId: string; conversationId: string; userId: string; runId: string;
    agentId: string; type: string; model: string; job: Record<string, unknown>; metadata: Record<string, unknown>;
  }, signal?: AbortSignal): Promise<boolean | { taskId: string; status: string }> {
    return this.pool.transaction(async client => {
      const { conversationId, userId, runId, agentId, metadata, approval } = input;
      const { rows } = await this.query(
        "SELECT metadata FROM conversations WHERE id=? AND user_id=? AND active_run_id=? AND agent_id=?",
        [conversationId, userId, runId, agentId],
      );
      if (!rows.length) return false;
      if (metadata.chatSubmissionKey) {
        const previous = await client.query(
          `SELECT metadata->>'submissionTaskId' AS taskId, status FROM messages WHERE conversation_id=? AND metadata->>'chatSubmissionKey'=?`,
          [conversationId, metadata.chatSubmissionKey],
        );
        if (previous.rows.length) return previous.rows[0];
      }
      const hold = rows[0].metadata.mediaHold;
      if (hold?.sourceMessageId !== approval?.sourceMessageId) return false;
      if (approval) {
        const kind = metadata.mediaType;
        if (kind !== "image" && kind !== "video") return false;
        const accepted = hold.acceptedCount ?? 0;
        if (hold[kind] !== true || (hold[kind + "Count"] ?? 1) !== approval.count || accepted >= approval.count) return false;
        if (accepted + 1 === approval.count) delete rows[0].metadata.mediaHold;
        else hold.acceptedCount = accepted + 1;
        await client.query("UPDATE conversations SET metadata=? WHERE id=?", [JSON.stringify(rows[0].metadata), conversationId]);
      }
      await this.addMessage(input.messageId, conversationId, "assistant", "", {
        model: input.model, metadata, runId, status: "generating",
      });
      await this.createTask(input.taskId, input.type, input.job, userId);
      return true;
    }, signal);
  }

  async failUnpublishedChatGeneration(taskId: string, messageId: string, error: string): Promise<boolean> {
    return this.pool.transaction(async client => {
      const failed = await client.query(
        "UPDATE tasks SET status='failed',error=?,updated_at=now() WHERE id=? AND status='pending' AND attempts=0", [error, taskId],
      );
      if (!failed.rowCount) return false;
      const message = await client.query(
        `UPDATE messages SET status='failed',metadata=json_set(metadata,'$.status','failed','$.error',?)
         WHERE id=? AND metadata->>'taskId'=? AND status='generating'`, [error, messageId, taskId],
      );
      return message.rowCount === 1;
    });
  }

  async createTask(
    id: string,
    type: string,
    input: unknown,
    userId: string,
  ): Promise<void> {
    await this.query(
      `INSERT INTO tasks (id, type, input, user_id)
       VALUES ($1, $2, $3, $4)`,
      [id, type, JSON.stringify(input), userId]
    );
  }

  async findOriginalImageTask(conversationId: string, messageId: string, userId: string): Promise<StoredTask | null> {
    const { rows } = await this.query(
      `SELECT * FROM tasks WHERE user_id = $1 AND type = 'image.generate'
       AND input->>'conversationId' = $2 AND input->>'assistantMessageId' = $3
       ORDER BY created_at DESC LIMIT 1`,
      [userId, conversationId, messageId],
    );
    return rows[0] ?? null;
  }

  async getTask(id: string): Promise<StoredTask | null> {
    const { rows } = await this.query(
      "SELECT * FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0] ?? null;
  }

  async updateTaskStatus(id: string, status: string): Promise<void> {
    await this.query(
      "UPDATE tasks SET status = $1, updated_at = now() WHERE id = $2",
      [status, id]
    );
  }

  /** Only pending tasks are claimable. Recovery first verifies that resuming is safe. */
  async markTaskRunning(id: string, attempts: number): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE tasks SET status = 'running', attempts = $2, stage = NULL, error = NULL, error_code = NULL, updated_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [id, attempts]
    );
    return (rowCount ?? 0) > 0;
  }

  async getTaskStatus(id: string): Promise<string | null> {
    const { rows } = await this.query(
      "SELECT status FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0]?.status ?? null;
  }

  /** Cancel a task if it hasn't already reached a terminal state. Returns whether a row changed. */
  async cancelTask(id: string): Promise<boolean> {
    const { rowCount } = await this.query(
      "UPDATE tasks SET status = 'cancelled', stage = '已请求取消', updated_at = now() WHERE id = $1 AND status IN ('pending','running')",
      [id]
    );
    return (rowCount ?? 0) > 0;
  }

  async getTaskVendorId(id: string): Promise<string | null> {
    const { rows } = await this.query(
      "SELECT vendor_task_id FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0]?.vendor_task_id ?? null;
  }

  /**
   * A NULL vendor ID is unclaimed. The empty string records a committed intent
   * until we receive a nonempty vendor ID. Never reset this on worker restart.
   */
  async claimVideoSubmission(id: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.query(
      `UPDATE tasks SET vendor_task_id = '', updated_at = now()
       WHERE id = $1 AND user_id = $2 AND type = 'video.generate' AND status = 'running'
         AND vendor_task_id IS NULL`,
      [id, userId]
    );
    return rowCount === 1;
  }

  async setTaskVendorId(id: string, vendorTaskId: string): Promise<void> {
    await this.query(
      "UPDATE tasks SET vendor_task_id = $1, updated_at = now() WHERE id = $2",
      [vendorTaskId, id]
    );
  }

  /** Progress of a render that is resumed and runs clips in parallel: a lower value (a clip
   * restarting, a vendor reporting less) never moves the shown bar back. */
  async raiseTaskProgress(id: string, progress: number, stage: string): Promise<void> {
    await this.query(
      "UPDATE tasks SET progress = MAX(COALESCE(progress, 0), $1), stage = $3, updated_at = now() WHERE id = $2",
      [progress, id, stage]
    );
  }

  async updateTaskProgress(id: string, progress: number, stage?: string): Promise<void> {
    if (stage === undefined) {
      await this.query(
        "UPDATE tasks SET progress = $1, updated_at = now() WHERE id = $2",
        [progress, id]
      );
    } else {
      await this.query(
        "UPDATE tasks SET progress = $1, stage = $3, updated_at = now() WHERE id = $2",
        [progress, id, stage]
      );
    }
  }

  // Success/failure only apply to live tasks: 'cancelled' (and any other
  // terminal state) must survive a slower worker finishing after the cancel.
  async setTaskResult(id: string, output: unknown): Promise<void> {
    await this.query(
      `UPDATE tasks SET output = $1, status = 'succeeded', progress = 100, updated_at = now()
       WHERE id = $2 AND status IN ('pending','running')`,
      [JSON.stringify(output), id]
    );
  }

  /** `errorCode` is always written, so a later failure never shows an earlier cause. */
  async setTaskError(id: string, error: string, errorCode?: string): Promise<void> {
    await this.pool.transaction(async client => {
      const { rows } = await this.query(
        `UPDATE tasks SET error=?,error_code=?,status='failed',updated_at=now()
         WHERE id=? AND status IN ('pending','running') RETURNING type,input,user_id`, [error, errorCode, id],
      );
      const task = rows[0];
      if (!task?.input?.conversationId) return;
      if (task.type === "image.set_redo" && task.input.redoMessageId) {
        // A provider deleted while queued can fail before the redo handler has a chance to clear its card.
        await client.query(
          `UPDATE messages AS m SET metadata=json_set(m.metadata,'$.redo.status','failed','$.redo.error','生成任务失败')
           FROM conversations c WHERE m.id=? AND m.conversation_id=? AND c.id=m.conversation_id AND c.user_id=?
             AND m.metadata->>'$.redo.taskId'=? AND m.metadata->>'$.redo.status'='running'`,
          [task.input.redoMessageId, task.input.conversationId, task.user_id, id],
        );
        return;
      }
      if (!task.input.assistantMessageId) return;
      await client.query(
        `UPDATE messages AS m SET status='failed',metadata=json_set(m.metadata,'$.status','failed','$.error','生成任务失败')
         FROM conversations c WHERE m.id=? AND m.conversation_id=? AND m.conversation_id=c.id AND c.user_id=?
         AND m.metadata->>'taskId'=? AND m.status='generating'`,
        [task.input.assistantMessageId, task.input.conversationId, task.user_id, id],
      );
    });
  }
}
