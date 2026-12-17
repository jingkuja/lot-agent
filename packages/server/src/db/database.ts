import pg from "pg";
import {
  DEFAULT_INSTALLED_AGENT_IDS,
  GENERAL_AGENT_ID,
  nextSortOrder,
  promotedSortOrder,
} from "../agents/install-order.js";
import { normalizeApiKeyEntries, type RawApiKeyEntry } from "./api-key-entry.js";
import { SecretBox, createSecretBox, sha256Hex } from "../auth/secret-box.js";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations/index.js";
import { maskPhone } from "./phone.js";

/** The object a digital employee conversation is about. Validated and labelled by the module. */
export interface ConversationFocus {
  type: string;
  id: string;
  label: string;
}

export interface Conversation {
  channel?: "feishu" | null;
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
  /** Conversation-scoped, monotonically increasing order key (report #20).
   * BIGINT — pg returns it as a string, converted to number in getMessages. */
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
  /** Display-safe phone value; the raw number is never persisted locally. */
  phone?: string | null;
  wechat_openid?: string | null;
  wechat_unionid?: string | null;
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

export interface StoredReviewLog {
  id: string;
  user_id: string;
  task_id: string | null;
  content_type: string;
  verdict: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface StoredPlatformAccount {
  id: string;
  user_id: string;
  platform: string;
  access_token: string;
  expires_at: string | null;
  created_at: string;
}

export interface StoredPublishRecord {
  id: string;
  user_id: string;
  platform: string;
  title: string | null;
  status: string;
  published_url: string | null;
  created_at: string;
}

export interface DBConfig {
  max?: number;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

const DEFAULT_CONFIG: DBConfig = {
  host: "localhost",
  port: 5432,
  user: "postgres",
  // No default password — must be supplied via config
  password: "",
  database: "lot",
};

function parsePgBigInt(value: number | string, column: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`invalid ${column} returned by PostgreSQL`);
  }
  return parsed;
}

export class DB {
  readonly pool: pg.Pool;
  private readonly secretBox: SecretBox;

  /**
   * `secretBox` defaults to `createSecretBox()` (reads `SECRET_MASTER_KEY`
   * from the environment) so both the server and worker process — which
   * construct `DB` independently but share the same env — encrypt/decrypt
   * consistently with zero extra wiring. Tests that don't care about
   * encryption can pass an explicit passthrough `new SecretBox(undefined)`
   * to avoid depending on env state.
   */
  constructor(config?: Partial<DBConfig>, secretBox: SecretBox = createSecretBox()) {
    const cfg = { ...DEFAULT_CONFIG, ...config };
    this.pool = new pg.Pool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      max: cfg.max ?? 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    this.secretBox = secretBox;
  }

  /** Normalizes/decrypts a user row in place (mutates and returns `row`).
   * PostgreSQL BIGINT values are strings in `pg`; convert the user/token ids
   * here so callers do not accidentally serialize them as JSON strings.
   * Single choke point so every read path (getUserById, upsertUserByExternalId, …)
   * returns normalized plaintext consistently. */
  private openUserRow<T extends {
    external_user_id?: number | string | null;
    managed_token_id?: number | string | null;
    api_key?: string | null;
    api_keys?: unknown;
    managed_api_key?: string | null;
  }>(row: T): T {
    if (row.external_user_id != null) {
      row.external_user_id = parsePgBigInt(row.external_user_id, "external_user_id") as T["external_user_id"];
    }
    if (row.managed_token_id != null) {
      row.managed_token_id = parsePgBigInt(row.managed_token_id, "managed_token_id") as T["managed_token_id"];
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

  /**
   * Run idempotent schema migrations. Owned by the SERVER process ONLY — the
   * worker must not call this (see workers/index.ts). Keeping a single migration
   * owner avoids two containers issuing concurrent DDL on startup, and means a
   * worker never depends on / waits for the server to finish migrating: it just
   * uses the pool created in the constructor.
   */
  async migrate(): Promise<void> {
    await runMigrations(this.pool, migrations);

    // Keep the physical schema as the source of truth during rolling upgrades.
    // A previous deployment can have recorded migration 19 while its DDL was
    // interrupted or applied to a different database; managed login writes
    // this column, so repair that drift before the server accepts requests.
    await this.pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(32)
    `);
  }

  async listConversationProjects(userId: string) {
    const { rows } = await this.pool.query(
      "SELECT * FROM conversation_projects WHERE user_id = $1 ORDER BY created_at DESC, id DESC", [userId]);
    return rows;
  }

  async createConversationProject(id: string, userId: string, name: string) {
    const { rows } = await this.pool.query(
      "INSERT INTO conversation_projects (id, user_id, name) VALUES ($1, $2, $3) RETURNING *", [id, userId, name]);
    return rows[0];
  }

  async ownsConversationProject(id: string, userId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      "SELECT id FROM conversation_projects WHERE id = $1 AND user_id = $2", [id, userId]);
    return rows.length > 0;
  }

  async setConversationProject(id: string, userId: string, projectId: string | null) {
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
      `INSERT INTO conversations (id, title, model, provider, agent_id, user_id, metadata, project_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING *`,
      [id, title, model ?? null, provider ?? null, agentId ?? "general", userId ?? "default", JSON.stringify(metadata ?? {}), projectId ?? null]
    );
    return rows[0];
  }

  async getConversationAgentId(id: string): Promise<string> {
    const { rows } = await this.pool.query(
      "SELECT agent_id FROM conversations WHERE id = $1",
      [id]
    );
    return rows[0]?.agent_id ?? "general";
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM conversations WHERE id = $1",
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
    const where: string[] = ["status = 'active'"];
    // Exclude empty shells (0-message conversations, e.g. a chat that was
    // created but whose first send never persisted, or seed rows). They render
    // identically to a brand-new chat, so surfacing one as the "latest"
    // conversation makes the workspace look like it always opens a new chat.
    where.push(
      "(channel = 'feishu' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id))"
    );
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
        `(COALESCE(channel='feishu',false), updated_at, id) < (SELECT COALESCE(channel='feishu',false), updated_at, id FROM conversations WHERE id = $${params.length} ${userId ? " AND user_id = $1" : ""})`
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
    )} ORDER BY COALESCE(channel='feishu',false) DESC, updated_at DESC, id DESC`;
    if (hasPaging) {
      params.push(limit);
      sql += ` LIMIT $${params.length}`;
    }

    const { rows } = await this.pool.query(sql, params);
    return rows;
  }

  async deleteConversation(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "UPDATE conversations SET status = 'deleted' WHERE id = $1",
      [id]
    );
    return (rowCount ?? 0) > 0;
  }

  /** Shallow-merge keys into a conversation's metadata JSONB. */
  async mergeConversationMetadata(
    id: string,
    patch: Record<string, unknown>,
    runId?: string,
  ): Promise<void> {
    const { rowCount } = await this.pool.query(
      "UPDATE conversations SET metadata = metadata || $1::jsonb WHERE id = $2 AND ($3::uuid IS NULL OR active_run_id=$3)",
      [JSON.stringify(patch), id, runId]
    );
    if (runId && !rowCount) throw new Error("Conversation run no longer owns the execution lease");
  }

  async getConversationCustomerContext(
    id: string,
    userId: string
  ): Promise<{ id: string; displayName: string } | null> {
    const { rows } = await this.pool.query(
      `SELECT metadata->'digitalEmployeeFocus' AS focus, metadata->'digitalEmployeeCurrentProfile' AS context
       FROM conversations WHERE id = $1 AND user_id = $2 AND status = 'active'`,
      [id, userId]
    );
    const focus = rows[0]?.focus as Partial<ConversationFocus> | null | undefined;
    if (focus) {
      return focus.type === "customer" && typeof focus.id === "string" && typeof focus.label === "string"
        ? { id: focus.id, displayName: focus.label }
        : null;
    }
    const value = rows[0]?.context;
    if (!value || typeof value !== "object") return null;
    const profileId = (value as Record<string, unknown>).id;
    const displayName = (value as Record<string, unknown>).displayName;
    return typeof profileId === "string" && typeof displayName === "string"
      ? { id: profileId, displayName }
      : null;
  }

  async setConversationCustomerContext(
    id: string,
    userId: string,
    profile: { id: string; displayName: string } | null
  ): Promise<boolean> {
    return this.setConversationFocus(id, userId, profile && { type: "customer", id: profile.id, label: profile.displayName });
  }

  /** Replaces the older customer-only field, so a conversation holds one object at a time. */
  async setConversationFocus(id: string, userId: string, focus: ConversationFocus | null): Promise<boolean> {
    const { rowCount } = focus
      ? await this.pool.query(
          `UPDATE conversations
           SET metadata = (metadata - 'digitalEmployeeCurrentProfile') || jsonb_build_object('digitalEmployeeFocus', $1::jsonb)
           WHERE id = $2 AND user_id = $3 AND status = 'active'`,
          [JSON.stringify(focus), id, userId]
        )
      : await this.pool.query(
          `UPDATE conversations SET metadata = metadata - 'digitalEmployeeCurrentProfile' - 'digitalEmployeeFocus'
           WHERE id = $1 AND user_id = $2 AND status = 'active'`,
          [id, userId]
        );
    return (rowCount ?? 0) > 0;
  }

  async updateConversationTitle(id: string, title: string): Promise<void> {
    await this.pool.query(
      "UPDATE conversations SET title = $1 WHERE id = $2",
      [title, id]
    );
  }

  async setConversationModel(id: string, modelId: string, providerId?: string): Promise<void> {
    await this.pool.query(
      "UPDATE conversations SET model = $1, provider = $3 WHERE id = $2",
      [modelId, id, providerId ?? null]
    );
  }

  /**
   * Atomic run-lease claim (report #20 concurrency half / architecture #10).
   * Two tabs/devices sending into the same conversation at once must not both
   * start a turn — this is a plain CAS, not a queue: a caller that loses the
   * race gets `false` back and the route turns that into an immediate 409,
   * it never waits/retries.
   *
   * Succeeds (claims the lease) when the conversation has no active run, OR
   * its existing lease is older than `staleMs`. The staleness branch exists
   * purely as a crash/hang fallback for a holder process that died mid-turn
   * without reaching its `finally`/release — a live request never needs it,
   * since nothing refreshes `run_started_at` mid-stream. Returns whether THIS
   * call won the claim (`false` also covers an unknown conversationId).
   */
  async claimConversationRun(
    conversationId: string,
    runId: string,
    staleMs: number
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE conversations
       SET active_run_id = $2, run_started_at = now()
       WHERE id = $1
         AND (active_run_id IS NULL OR run_started_at < now() - make_interval(secs => $3::double precision / 1000.0))`,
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
    await this.pool.query(
      `UPDATE conversations SET active_run_id = NULL, run_started_at = NULL
       WHERE id = $1 AND active_run_id = $2`,
      [conversationId, runId]
    );
  }

  async renewConversationRun(conversationId: string, runId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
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
    // seq is allocated atomically via the `alloc` CTE: the UPDATE takes a row
    // lock on the owning conversation, so concurrent inserts into the same
    // conversation serialize on that lock and each gets a distinct,
    // gap-free-per-writer next_seq (report #20). If the conversation row
    // doesn't exist, `alloc` returns zero rows and the INSERT...SELECT
    // inserts zero rows — stricter than the previous behavior (which would
    // have silently inserted an orphaned message), and acceptable since a
    // conversation_id with no owning row is already a caller bug.
    const { rowCount } = await this.pool.query(
      `WITH alloc AS (
         UPDATE conversations SET next_seq = next_seq + 1,
           metadata = CASE WHEN $12::jsonb IS NULL THEN metadata
             WHEN $12::jsonb = 'null'::jsonb THEN metadata - 'mediaHold'
             ELSE jsonb_set(COALESCE(metadata,'{}'::jsonb), '{mediaHold}', $12::jsonb) END
         WHERE id = $2 AND ($11::uuid IS NULL OR active_run_id = $11) RETURNING next_seq
       )
       INSERT INTO messages (id, conversation_id, role, content, tool_call_id, token_count, model, latency_ms, metadata, status, seq)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, alloc.next_seq FROM alloc`,
      [
        id,
        conversationId,
        role,
        content,
        options.toolCallId ?? null,
        options.tokenCount ?? null,
        options.model ?? null,
        options.latencyMs ?? null,
        JSON.stringify(options.metadata ?? {}),
        options.status ?? "completed",
        options.runId ?? null,
        role === "user" && options.mediaHold !== undefined ? JSON.stringify(options.mediaHold) : null,
      ]
    );
    if (options.runId && !rowCount) throw new Error("Conversation execution lease lost before message persistence");
  }

  async updateChannelMessage(id: string, conversationId: string, content: string, metadata: Record<string, unknown>, runId: string) {
    const result = await this.pool.query(`UPDATE messages m SET content=$3,metadata=m.metadata || $4::jsonb
      FROM conversations c WHERE m.id=$1 AND m.conversation_id=$2 AND c.id=m.conversation_id AND c.active_run_id=$5`,
    [id,conversationId,content,JSON.stringify(metadata),runId]);
    if (!result.rowCount) throw new Error("Conversation execution lease lost before channel result persistence");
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
    await this.pool.query(
      `UPDATE messages m SET status = $1, metadata = $2::jsonb ||
         CASE WHEN m.metadata @> '{"chatGeneration":true}' THEN '{"chatGeneration":true}'::jsonb ELSE '{}'::jsonb END ||
         CASE WHEN m.metadata ? 'chatSubmissionKey' THEN jsonb_build_object(
           'chatSubmissionKey', m.metadata->'chatSubmissionKey', 'submissionTaskId', m.metadata->'submissionTaskId'
         ) ELSE '{}'::jsonb END ||
         CASE WHEN m.metadata ? 'providerId' THEN jsonb_build_object('providerId',m.metadata->'providerId') ELSE '{}'::jsonb END ||
         CASE WHEN m.metadata ? 'requestId' THEN jsonb_build_object(
           'requestId', m.metadata->'requestId',
           'userMessageId', m.metadata->'userMessageId',
           'imageInput', m.metadata->'imageInput',
           'submissionTaskId', COALESCE(m.metadata->>'submissionTaskId', $2::jsonb->>'taskId')
         ) ELSE '{}'::jsonb END
       FROM conversations c
       WHERE m.id = $3
         AND m.conversation_id = $4
         AND c.id = m.conversation_id
         AND c.user_id = $5
         AND m.status = 'generating'`,
      [patch.status, JSON.stringify(patch.metadata), messageId, owner.conversationId, owner.userId]
    );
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
    await this.pool.query(
      `UPDATE messages m
       SET status = 'cancelled', metadata = m.metadata || '{"status":"cancelled"}'::jsonb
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
    await this.pool.query(
      `UPDATE messages m
       SET status = 'failed',
           metadata = COALESCE(m.metadata, '{}'::jsonb)
             || jsonb_build_object('status', 'failed', 'error', $4::text)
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
    const { rows } = await this.pool.query(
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
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT m.metadata FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id = $1 AND m.conversation_id = $2 AND c.user_id = $3
         FOR UPDATE OF m`,
        [messageId, owner.conversationId, owner.userId]
      );
      const current = rows[0]?.metadata;
      const metadata = typeof current === "string" ? JSON.parse(current) : current;
      const next = metadata && typeof metadata === "object" ? update(metadata as Record<string, unknown>) : null;
      if (!next) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query("UPDATE messages SET metadata = $1 WHERE id = $2", [JSON.stringify(next), messageId]);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Add one composed picture to a finished generation message; the append is atomic, so two requests keep both. */
  async appendGenerationComposite(
    messageId: string,
    composite: { url: string; mime: string; layout: string; gap: boolean },
    owner: { conversationId: string; userId: string }
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE messages m
       SET metadata = jsonb_set(m.metadata, '{composites}', COALESCE(m.metadata->'composites', '[]'::jsonb) || $1::jsonb)
       FROM conversations c
       WHERE m.id = $2
         AND m.conversation_id = $3
         AND c.id = m.conversation_id
         AND c.user_id = $4
         AND m.metadata->>'status' = 'completed'
         AND COALESCE(m.metadata->'redo'->>'status', '') <> 'running'`,
      [JSON.stringify([composite]), messageId, owner.conversationId, owner.userId]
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
    const { rowCount } = await this.pool.query(
      `UPDATE messages m
       SET status = 'generating',
           metadata = COALESCE(m.metadata, '{}'::jsonb) || '{"status":"generating"}'::jsonb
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
    const { rows } = await this.pool.query(
      `SELECT * FROM messages WHERE conversation_id = $1 AND role = 'assistant'
        AND metadata->>'kind' = 'generation' AND metadata->>'mediaType' = 'image'
        AND metadata->>'requestId' = $2 LIMIT 1`,
      [conversationId, requestId],
    );
    return rows[0] ?? null;
  }

  async getMessages(conversationId: string): Promise<StoredMessage[]> {
    // NULLS FIRST is pure defense: every row should have a non-null seq after
    // the 0002 migration's backfill + the atomic allocation in addMessage.
    // created_at stays as the tiebreaker for defense-in-depth, not because
    // seq can actually collide within a conversation (idx_messages_conv_seq
    // enforces uniqueness).
    const { rows } = await this.pool.query(
      "SELECT * FROM messages WHERE conversation_id = $1 ORDER BY seq ASC NULLS FIRST, created_at ASC",
      [conversationId]
    );
    // seq is BIGINT — pg returns it as a string; convert so callers get a number.
    return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
  }

  async getToolCallsForConversation(conversationId: string): Promise<Map<string, StoredToolCall[]>> {
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query<Pick<StoredMessage, "content" | "metadata">>(
      `SELECT m.content, m.metadata FROM messages m JOIN conversations c ON c.id=m.conversation_id
       WHERE c.id=$1 AND c.active_run_id=$2 AND c.user_id=$3 AND m.id=$4 AND m.role='user'
         AND NOT EXISTS (SELECT 1 FROM messages later WHERE later.conversation_id=c.id AND later.seq>m.seq
           AND (later.role='user' OR later.metadata @> '{"kind":"generation"}' OR later.metadata @> '{"chatGeneration":true}'))
         AND NOT EXISTS (SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
           WHERE r.conversation_id=c.id AND r.source_message_id=m.id AND s.effect='write'
           AND s.status IN ('running','succeeded','unknown_outcome'))`,
      [conversationId, runId, userId, sourceId],
    );
    return rows[0];
  }

  /** Keep the source ID stable. Publish the replacement and retire the old reply together. */
  async retireRegeneratedTurn(conversationId: string, runId: string, sourceId: string) {
    const { rowCount } = await this.pool.query(
      `WITH boundary AS (
         SELECT src.seq FROM conversations c JOIN messages src ON src.conversation_id=c.id
         WHERE c.id=$1 AND c.active_run_id=$2 AND src.id=$3 AND src.role='user'
           AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.seq>src.seq AND m.role='user')
           AND NOT EXISTS (SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
             WHERE r.conversation_id=c.id AND r.source_message_id=src.id AND r.id<>$2 AND s.effect='write'
               AND s.status IN ('running','succeeded','unknown_outcome'))
         FOR UPDATE OF c
       ), accepted AS (
         UPDATE messages m SET metadata=m.metadata-'replacementRunId'
         FROM boundary b WHERE m.conversation_id=$1 AND m.seq>b.seq AND m.metadata->>'replacementRunId'=$2::uuid::text
         RETURNING m.id
       ), deleted AS (
         DELETE FROM messages m USING boundary b WHERE m.conversation_id=$1 AND m.seq>b.seq AND m.role IN ('assistant','tool')
           AND m.metadata->>'replacementRunId' IS DISTINCT FROM $2::uuid::text
           AND m.metadata->>'kind' IS DISTINCT FROM 'generation' AND m.metadata->>'chatGeneration' IS DISTINCT FROM 'true'
           AND EXISTS (SELECT 1 FROM accepted)
       ) UPDATE conversations SET metadata=COALESCE(metadata,'{}'::jsonb)-'contextSummary'
         WHERE id=$1 AND EXISTS (SELECT 1 FROM accepted)`,
      [conversationId, runId, sourceId],
    );
    if (!rowCount) throw new Error("The original turn has changed. Refresh the conversation.");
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
    const { rowCount } = await this.pool.query(
      `WITH deleted AS (
         DELETE FROM messages
         WHERE conversation_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
             WHERE r.conversation_id=$1 AND r.source_message_id=$2 AND s.effect='write'
               AND s.status IN ('running','succeeded','unknown_outcome')
           )
           AND seq >= (SELECT seq FROM messages WHERE id = $2 AND conversation_id = $1 AND role='user')
           AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id=$1 AND role='user'
             AND seq > (SELECT seq FROM messages WHERE id = $2 AND conversation_id = $1))
           AND NOT EXISTS (
             SELECT 1 FROM messages WHERE conversation_id = $1 AND (metadata @> '{"kind":"generation"}' OR metadata @> '{"chatGeneration":true}')
               AND seq >= (SELECT seq FROM messages WHERE id = $2 AND conversation_id = $1)
           )
         RETURNING id
       )
       UPDATE conversations SET metadata = COALESCE(metadata, '{}'::jsonb) - 'contextSummary' -
         CASE WHEN metadata->'mediaHold'->>'sourceMessageId'=$2::uuid::text THEN ARRAY['mediaHold'] ELSE ARRAY[]::text[] END
       WHERE id = $1 AND EXISTS (SELECT 1 FROM deleted)`,
      [conversationId, messageId]
    );
    if (rowCount) return true;
    const blocked = await this.pool.query(
      `SELECT 1 FROM messages WHERE conversation_id = $1 AND (metadata @> '{"kind":"generation"}' OR metadata @> '{"chatGeneration":true}')
         AND seq >= (SELECT seq FROM messages WHERE id = $2 AND conversation_id = $1) LIMIT 1`,
      [conversationId, messageId],
    );
    if (blocked.rowCount) return "paid_generation";
    const writes = await this.pool.query(`SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.id
      WHERE r.conversation_id=$1 AND r.source_message_id=$2 AND s.effect='write'
        AND s.status IN ('running','succeeded','unknown_outcome') LIMIT 1`, [conversationId, messageId]);
    return writes.rowCount ? "write_operation" : false;
  }

  async getRatingsForConversation(conversationId: string): Promise<Map<string, number>> {
    const { rows } = await this.pool.query(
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
    await this.pool.query(
      `INSERT INTO message_tool_calls (message_id, tool_call_id, tool_name, tool_input)
       VALUES ($1, $2, $3, $4)`,
      [messageId, toolCallId, toolName, JSON.stringify(toolInput)]
    );
  }

  async getToolCalls(messageId: string): Promise<StoredToolCall[]> {
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
      `INSERT INTO message_ratings (message_id, rating, feedback)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id) DO UPDATE SET rating = $2, feedback = $3, updated_at = now()
       RETURNING *`,
      [messageId, rating, feedback ?? null]
    );
    return rows[0];
  }

  async getRating(messageId: string): Promise<MessageRating | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM message_ratings WHERE message_id = $1",
      [messageId]
    );
    return rows[0] ?? null;
  }

  async removeRating(messageId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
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
    await this.pool.query(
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
      const { rows } = await this.pool.query(
        "SELECT * FROM traces WHERE conversation_id = $1 ORDER BY created_at DESC",
        [conversationId]
      );
      return rows;
    }
    const { rows } = await this.pool.query(
      "SELECT * FROM traces ORDER BY created_at DESC LIMIT 50"
    );
    return rows;
  }

  async getTrace(traceId: string): Promise<StoredTrace | null> {
    const { rows } = await this.pool.query(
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
    await this.pool.query(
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
    const { rows } = await this.pool.query(
      "SELECT * FROM spans WHERE trace_id = $1 ORDER BY start_time ASC",
      [traceId]
    );
    return rows;
  }

  // ── Assets ──

  async getOwnedImageShare(storageKey: string, userId: string): Promise<{ token: string | null } | null> {
    const { rows } = await this.pool.query(
      `SELECT share_token AS token FROM assets WHERE storage_key = $1 AND user_id = $2
       AND (material_purpose = 'output' OR share_token IS NOT NULL OR EXISTS(
         SELECT 1 FROM generation_asset_references r WHERE r.asset_id = assets.id AND r.role = 'output'))
       AND ((type = 'image' AND mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')) OR (type = 'video' AND mime = 'video/mp4'))`,
      [storageKey, userId]
    );
    return rows[0] ?? null;
  }

  async createImageShare(storageKey: string, userId: string, token: string, title: string): Promise<{ token: string; title: string; url: string } | null> {
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
      `SELECT share_title AS title, url, mime FROM assets WHERE share_token = $1
       AND ((type = 'image' AND mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')) OR (type = 'video' AND mime = 'video/mp4'))`,
      [token]
    );
    return rows[0] ?? null;
  }

  async revokeImageShare(token: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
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
    await this.pool.query(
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
    const { rows } = await this.pool.query(
      "SELECT * FROM assets WHERE id = $1",
      [id]
    );
    return rows[0] ?? null;
  }

  /** The rows of `ids` that exist, in one query; ids must be UUIDs. */
  async getAssets(ids: string[]): Promise<StoredAsset[]> {
    if (!ids.length) return [];
    return (await this.pool.query("SELECT * FROM assets WHERE id = ANY($1::uuid[])", [ids])).rows;
  }

  async getUploadByStorageKey(key: string): Promise<StoredAsset | null> {
    const { rows } = await this.pool.query("SELECT * FROM assets WHERE type='upload' AND storage_key=$1", [key]);
    return rows[0] ?? null;
  }

  /** A generated file (not an upload) by its storage key, for the /static/assets access check. */
  async getGeneratedByStorageKey(key: string): Promise<StoredAsset | null> {
    const { rows } = await this.pool.query("SELECT * FROM assets WHERE type<>'upload' AND storage_key=$1 ORDER BY is_private DESC LIMIT 1", [key]);
    return rows[0] ?? null;
  }

  /** Privacy is monotonic. Removing material from a draft never republishes it. */
  async protectMarketingUpload(id: string, userId: string): Promise<void> {
    await this.pool.query("UPDATE assets SET is_private=true WHERE id=$1 AND user_id=$2 AND type='upload' AND NOT is_private", [id, userId]);
  }

  async listUserUploads(userId: string): Promise<StoredAsset[]> {
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
      `SELECT a.*, a.created_at::text AS cursor_time
       FROM assets a
       WHERE a.user_id = $1 AND a.type = 'image'
         AND (a.material_purpose = 'output' OR a.share_token IS NOT NULL
           OR EXISTS (SELECT 1 FROM generation_asset_references r WHERE r.asset_id = a.id AND r.role = 'output'))
         AND ($2::timestamptz IS NULL OR (a.created_at, a.id) < ($2::timestamptz, COALESCE($3::uuid, '00000000-0000-0000-0000-000000000000'::uuid)))
       ORDER BY a.created_at DESC, a.id DESC LIMIT $4`,
      [userId, opts?.before ?? null, opts?.beforeId ?? null, limit],
    );
    return rows;
  }

  async deleteUserUpload(id: string, userId: string): Promise<StoredAsset | null> {
    const { rows } = await this.pool.query(
      "DELETE FROM assets WHERE id = $1 AND user_id = $2 AND type = 'upload' RETURNING *",
      [id, userId]
    );
    return rows[0] ?? null;
  }

  // ── Users ──

  async upsertUserByEmail(email: string, name?: string): Promise<StoredUser> {
    const { rows } = await this.pool.query(
      `INSERT INTO users (email, name) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET name = COALESCE($2, users.name)
       RETURNING *`,
      [email, name ?? null]
    );
    return rows[0];
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE id = $1",
      [id]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async getUserByWechatOpenid(openid: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE wechat_openid = $1",
      [openid]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async bindUserWechat(
    userId: string,
    openid: string,
    unionid?: string | null
  ): Promise<"ok" | "taken" | "conflict"> {
    const user = await this.getUserById(userId);
    if (!user) return "conflict";
    if (user.wechat_openid && user.wechat_openid !== openid) return "conflict";
    if (user.wechat_openid === openid) {
      if (unionid && !user.wechat_unionid) {
        await this.pool.query(
          "UPDATE users SET wechat_unionid = $2 WHERE id = $1",
          [userId, unionid]
        );
      }
      return "ok";
    }
    const existing = await this.getUserByWechatOpenid(openid);
    if (existing && existing.id !== userId) return "taken";
    try {
      await this.pool.query(
        `UPDATE users
            SET wechat_openid = $2,
                wechat_unionid = COALESCE($3, wechat_unionid)
          WHERE id = $1`,
        [userId, openid, unionid ?? null]
      );
      return "ok";
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return "taken";
      throw err;
    }
  }

  async reassignWechatOpenid(
    userId: string,
    openid: string,
    unionid?: string | null
  ): Promise<"ok" | "taken" | "conflict"> {
    await this.pool.query(
      `UPDATE users
          SET wechat_openid = NULL,
              wechat_unionid = NULL
        WHERE wechat_openid = $1 AND id <> $2`,
      [openid, userId]
    );
    return this.bindUserWechat(userId, openid, unionid);
  }

  async upsertUserByExternalId(args: {
    externalUserId: number;
    username: string;
    apiKeys: RawApiKeyEntry[];
  }): Promise<StoredUser> {
    const activePlain = args.apiKeys[0]?.apiKey ?? null;
    const active = activePlain ? this.secretBox.seal(activePlain) : null;
    const sealedKeys = args.apiKeys.map((k) => ({ ...k, apiKey: this.secretBox.seal(k.apiKey) }));
    const { rows } = await this.pool.query(
      `INSERT INTO users (external_user_id, username, name, api_key, api_keys, email)
         VALUES ($1, $2, $2, $3, $4, $5)
       ON CONFLICT (external_user_id)
         DO UPDATE SET username = $2, api_key = $3, api_keys = $4
       RETURNING *`,
      [args.externalUserId, args.username, active, JSON.stringify(sealedKeys), `${args.username}@tokenhub.local`]
    );
    return this.openUserRow(rows[0]);
  }

  async upsertManagedUser(args: {
    externalUserId: number;
    username: string;
    name: string;
    email?: string | null;
    phone?: string | null;
    tokenId: number;
    apiKey: string;
    credentialVersion: number;
    status?: string;
  }): Promise<StoredUser> {
    const sealedManagedKey = this.secretBox.seal(args.apiKey);
    const { rows } = await this.pool.query(
      `INSERT INTO users (
         external_user_id, username, name, email, phone, managed_token_id,
         managed_api_key, credential_version, managed_key_status, managed_key_provisioned_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (external_user_id) DO UPDATE SET
         username = EXCLUDED.username,
         name = EXCLUDED.name,
         email = COALESCE(EXCLUDED.email, users.email),
         phone = COALESCE(EXCLUDED.phone, users.phone),
         managed_token_id = EXCLUDED.managed_token_id,
         managed_api_key = EXCLUDED.managed_api_key,
         credential_version = EXCLUDED.credential_version,
         managed_key_status = EXCLUDED.managed_key_status,
         managed_key_provisioned_at = now()
       RETURNING *`,
      [
        args.externalUserId,
        args.username,
        args.name,
        args.email?.trim() || null,
        maskPhone(args.phone),
        args.tokenId,
        sealedManagedKey,
        args.credentialVersion,
        args.status ?? "active",
      ]
    );
    return this.openUserRow(rows[0]);
  }

  async updateUserPhone(id: string, phone: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query(
      "UPDATE users SET phone = $2 WHERE id = $1 RETURNING *",
      [id, maskPhone(phone)]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async updateUserDisplayName(id: string, name: string): Promise<StoredUser | null> {
    const { rows } = await this.pool.query(
      "UPDATE users SET name = $2 WHERE id = $1 RETURNING *",
      [id, name]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async getUserByExternalId(externalUserId: number): Promise<StoredUser | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE external_user_id = $1",
      [externalUserId]
    );
    return rows[0] ? this.openUserRow(rows[0]) : null;
  }

  async countUserOwnedRecords(userId: string): Promise<{ conversations: number; assets: number; tasks: number }> {
    const { rows } = await this.pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM conversations WHERE user_id = $1) AS conversations,
         (SELECT COUNT(*)::int FROM assets WHERE user_id = $1) AS assets,
         (SELECT COUNT(*)::int FROM tasks WHERE user_id = $1) AS tasks`,
      [userId]
    );
    return {
      conversations: Number(rows[0]?.conversations ?? 0),
      assets: Number(rows[0]?.assets ?? 0),
      tasks: Number(rows[0]?.tasks ?? 0),
    };
  }

  async reassignUserOwnedData(fromUserId: string, toUserId: string): Promise<void> {
    if (!fromUserId || !toUserId || fromUserId === toUserId) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO user_balance (user_id, balance, daily_limit, monthly_limit)
         SELECT $1, balance, daily_limit, monthly_limit FROM user_balance WHERE user_id = $2
         ON CONFLICT (user_id) DO UPDATE SET
           balance = user_balance.balance + EXCLUDED.balance,
           updated_at = now()`,
        [toUserId, fromUserId]
      );
      await client.query("DELETE FROM user_balance WHERE user_id = $1", [fromUserId]);
      const { rows } = await client.query<{ table_name: string; column_name: string }>(
        `SELECT c.table_name, c.column_name
           FROM information_schema.columns c
           JOIN information_schema.tables t
             ON t.table_schema = c.table_schema AND t.table_name = c.table_name
          WHERE c.table_schema = 'public'
            AND t.table_type = 'BASE TABLE'
            AND c.column_name IN ('user_id', 'owner_user_id')
            AND c.table_name NOT IN ('users', 'sessions', 'schema_migrations', 'user_balance')`
      );
      for (const row of rows) {
        await reassignUserColumn(client, row.table_name, row.column_name, fromUserId, toUserId);
      }
      await client.query("DELETE FROM sessions WHERE user_id = $1", [fromUserId]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async deleteLocalUser(userId: string): Promise<void> {
    await this.pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    await this.pool.query("DELETE FROM users WHERE id = $1", [userId]);
  }

  async getUserApiKey(userId: string, managedOnly = false): Promise<string | null> {
    const { rows } = await this.pool.query(
      "SELECT managed_api_key, api_key FROM users WHERE id = $1",
      [userId]
    );
    const raw = rows[0]?.managed_api_key ?? (managedOnly ? null : rows[0]?.api_key) ?? null;
    return raw ? this.secretBox.open(raw) : null;
  }

  async getUserRuntimeApiKeys(userId: string, managedOnly = false): Promise<RawApiKeyEntry[]> {
    const { rows } = await this.pool.query(
      "SELECT managed_api_key, api_keys FROM users WHERE id = $1",
      [userId]
    );
    const managed = rows[0]?.managed_api_key as string | null | undefined;
    if (managed) {
      return [{ apiKey: this.secretBox.open(managed), name: "Lot Agent 托管订阅" }];
    }
    if (managedOnly) return [];
    return normalizeApiKeyEntries(rows[0]?.api_keys).map((entry) => ({
      ...entry,
      apiKey: this.secretBox.open(entry.apiKey),
    }));
  }

  async getUserApiKeys(userId: string): Promise<RawApiKeyEntry[]> {
    const { rows } = await this.pool.query(
      "SELECT api_keys FROM users WHERE id = $1",
      [userId]
    );
    return normalizeApiKeyEntries(rows[0]?.api_keys).map((e) => ({
      ...e,
      apiKey: this.secretBox.open(e.apiKey),
    }));
  }

  /** Sets the single per-user active key (`users.api_key`); shared across all of that
   * account's concurrent sessions, not per-session. */
  async setActiveApiKey(userId: string, index: number): Promise<string> {
    const keys = await this.getUserApiKeys(userId); // already plaintext (decrypted above)
    if (!Number.isInteger(index) || index < 0 || index >= keys.length) {
      throw new Error("index_out_of_range");
    }
    const active = keys[index].apiKey;
    await this.pool.query("UPDATE users SET api_key = $1 WHERE id = $2", [
      this.secretBox.seal(active),
      userId,
    ]);
    return active;
  }

  // ── Sessions ──

  /**
   * Stores only `sha256(token)` (see report #15) — the raw token never
   * touches the DB. `session-store.ts` still hands us/receives the raw
   * token; hashing is entirely internal to this class.
   */
  async createSession(userId: string, token: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [userId, sha256Hex(token), expiresAt.toISOString()]
    );
  }

  async getSessionByToken(token: string): Promise<{ user_id: string; expires_at: string } | null> {
    const { rows } = await this.pool.query(
      "SELECT user_id, expires_at FROM sessions WHERE token_hash = $1",
      [sha256Hex(token)]
    );
    return rows[0] ?? null;
  }

  async touchSession(token: string): Promise<void> {
    await this.pool.query(
      "UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1",
      [sha256Hex(token)]
    );
  }

  async deleteSession(token: string): Promise<void> {
    await this.pool.query("DELETE FROM sessions WHERE token_hash = $1", [sha256Hex(token)]);
  }

  /**
   * Sweep hard-expired session rows (#16). `SessionStore.resolve` already
   * treats an expired row as invalid via `token_hash` lookup, so these rows
   * are pure dead weight — nothing else reads them. Sliding renewal / device
   * management are explicitly out of scope (product decision per the review
   * report), this is cleanup only. Returns the number of rows removed.
   */
  async deleteExpiredSessions(): Promise<number> {
    const { rowCount } = await this.pool.query("DELETE FROM sessions WHERE expires_at < now()");
    return rowCount ?? 0;
  }

  // ── Review Logs ──

  async writeReviewLog(r: {
    userId: string;
    taskId?: string | null;
    contentType: string;
    verdict: string;
    detail: Record<string, unknown>;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO review_logs (user_id, task_id, content_type, verdict, detail)
       VALUES ($1, $2, $3, $4, $5)`,
      [r.userId, r.taskId ?? null, r.contentType, r.verdict, JSON.stringify(r.detail)]
    );
  }

  // ── Platform Accounts ──

  async upsertPlatformAccount(a: {
    userId: string;
    platform: string;
    accessToken: string;
    expiresAt?: Date | null;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO platform_accounts (user_id, platform, access_token, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, platform) DO UPDATE SET access_token = EXCLUDED.access_token, expires_at = EXCLUDED.expires_at`,
      [a.userId, a.platform, this.secretBox.seal(a.accessToken), a.expiresAt ?? null]
    );
  }

  async getPlatformAccount(userId: string, platform: string): Promise<StoredPlatformAccount | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM platform_accounts WHERE user_id = $1 AND platform = $2",
      [userId, platform]
    );
    if (!rows[0]) return null;
    return { ...rows[0], access_token: this.secretBox.open(rows[0].access_token) };
  }

  // ── Publish Records ──

  async createPublishRecord(p: {
    userId: string;
    platform: string;
    title: string;
    status: string;
    publishedUrl: string;
  }): Promise<StoredPublishRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO publish_records (user_id, platform, title, status, published_url)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [p.userId, p.platform, p.title, p.status, p.publishedUrl]
    );
    return rows[0];
  }

  async getPublishRecords(userId: string, limit = 100): Promise<StoredPublishRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM publish_records WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, limit]
    );
    return rows;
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
      await this.pool.query(`INSERT INTO usage_logs (user_id,task_id,model_id,model_type,input_count,output_count,total_cost,idempotency_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (user_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [u.userId, u.taskId ?? null, u.modelId, u.modelType, u.inputCount, u.outputCount, u.totalCost, u.idempotencyKey]);
      return;
    }
    await this.pool.query(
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
    const { rows } = await this.pool.query(
      `SELECT id, user_id, task_id, model_id, model_type, input_count, output_count,
              total_cost::float8 AS total_cost, created_at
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
      groupExpr = "date_trunc('day', created_at)::date";
      keyExpr = "date_trunc('day', created_at)::date::text";
    }
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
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
    const { rows } = await this.pool.query(
      `SELECT COALESCE(SUM(total_cost), 0) AS total
       FROM usage_logs WHERE user_id = $1 AND created_at >= date_trunc('day', now())`,
      [userId]
    );
    return Number(rows[0].total);
  }

  async getMonthlySpend(userId: string): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT COALESCE(SUM(total_cost), 0) AS total
       FROM usage_logs WHERE user_id = $1 AND created_at >= date_trunc('month', now())`,
      [userId]
    );
    return Number(rows[0].total);
  }

  async getTotalSpend(userId: string): Promise<number> {
    const { rows } = await this.pool.query(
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
        await this.pool.query(
          `SELECT agent_id, sort_order FROM user_agents
           WHERE user_id = $1 ORDER BY sort_order ASC`,
          [userId]
        )
      ).rows;

    let rows = await read();
    if (rows.length === 0) {
      // 懒播种默认安装集(image/video/ppt),sort_order 按数组下标。
      for (let i = 0; i < DEFAULT_INSTALLED_AGENT_IDS.length; i++) {
        await this.pool.query(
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
    const { rows } = await this.pool.query(
      `SELECT sort_order FROM user_agents WHERE user_id = $1`,
      [userId]
    );
    const order = nextSortOrder(rows.map((r) => Number(r.sort_order)));
    await this.pool.query(
      `INSERT INTO user_agents (user_id, agent_id, sort_order) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, agent_id) DO NOTHING`,
      [userId, agentId, order]
    );
  }

  async uninstallUserAgent(userId: string, agentId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM user_agents WHERE user_id = $1 AND agent_id = $2`,
      [userId, agentId]
    );
  }

  async promoteUserAgent(userId: string, agentId: string): Promise<void> {
    const { rows } = await this.pool.query(
      `SELECT sort_order FROM user_agents WHERE user_id = $1 AND agent_id <> $2`,
      [userId, GENERAL_AGENT_ID]
    );
    const order = promotedSortOrder(rows.map((r) => Number(r.sort_order)));
    await this.pool.query(
      `UPDATE user_agents SET sort_order = $3 WHERE user_id = $1 AND agent_id = $2`,
      [userId, agentId, order]
    );
  }

  async isUserAgentInstalled(userId: string, agentId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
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
  }): Promise<boolean | { taskId: string; status: string }> {
    const { rowCount } = await this.pool.query(
      `WITH alloc AS (
         SELECT next_seq + 1 AS next_seq, COALESCE((metadata->'mediaHold'->>'acceptedCount')::int, 0) AS accepted
         FROM conversations
         WHERE id = $3 AND user_id = $4 AND active_run_id = $5 AND agent_id = $6
           AND metadata->'mediaHold'->>'sourceMessageId' IS NOT DISTINCT FROM $11::text
           AND ($11 IS NULL OR (
             metadata->'mediaHold'->>($10::jsonb->>'mediaType')='true'
             AND COALESCE((metadata->'mediaHold'->>(($10::jsonb->>'mediaType') || 'Count'))::int, 1)=$12::int
             AND COALESCE((metadata->'mediaHold'->>'acceptedCount')::int, 0)<$12
           )) FOR UPDATE
       ), receipt AS (
         INSERT INTO messages (id, conversation_id, role, content, model, metadata, status, seq)
         SELECT $2::uuid, $3, 'assistant', '', $8, $10::jsonb, 'generating', next_seq FROM alloc
         ON CONFLICT (conversation_id, (metadata->>'chatSubmissionKey')) WHERE metadata ? 'chatSubmissionKey'
           DO NOTHING RETURNING seq
       ), advanced AS (
         UPDATE conversations SET next_seq = receipt.seq,
           metadata = CASE WHEN $11 IS NULL THEN metadata
             WHEN alloc.accepted + 1 >= $12 THEN metadata - 'mediaHold'
             ELSE jsonb_set(metadata, '{mediaHold,acceptedCount}', to_jsonb(alloc.accepted + 1)) END
         FROM receipt, alloc WHERE conversations.id = $3 RETURNING conversations.id
       )
       INSERT INTO tasks (id, type, user_id, input) SELECT $1::uuid, $7, $4, $9::jsonb FROM advanced`,
      [input.taskId, input.messageId, input.conversationId, input.userId, input.runId, input.agentId,
        input.type, input.model, JSON.stringify(input.job), JSON.stringify(input.metadata),
        input.approval?.sourceMessageId ?? null, input.approval?.count ?? null],
    );
    if (rowCount === 1) return true;
    const key = input.metadata.chatSubmissionKey;
    if (!key) return false;
    // A separate statement sees a concurrent winner after ON CONFLICT waited for its commit.
    const { rows } = await this.pool.query(
      `SELECT m.metadata->>'submissionTaskId' AS "taskId", m.status FROM messages m JOIN conversations c ON c.id=m.conversation_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.active_run_id=$3 AND c.agent_id=$4
         AND m.metadata ? 'chatSubmissionKey' AND m.metadata->>'chatSubmissionKey'=$5`,
      [input.conversationId, input.userId, input.runId, input.agentId, key],
    );
    return rows[0] ?? false;
  }

  /** If Redis delivery failed, fence off late delivery unless a worker already claimed the task. */
  async failUnpublishedChatGeneration(taskId: string, messageId: string, error: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `WITH failed AS (
         UPDATE tasks SET status = 'failed', error = $3, updated_at = now()
         WHERE id = $1 AND status = 'pending' AND attempts = 0 RETURNING id
       )
       UPDATE messages SET status = 'failed', metadata = metadata || jsonb_build_object('status', 'failed', 'error', $3::text)
       WHERE id = $2 AND metadata->>'taskId' = $1::uuid::text AND status = 'generating' AND EXISTS (SELECT 1 FROM failed)`,
      [taskId, messageId, error],
    );
    return rowCount === 1;
  }

  async createTask(
    id: string,
    type: string,
    input: unknown,
    userId: string,
    queueName = "lot-tasks"
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO tasks (id, type, input, user_id, queue_name)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, type, JSON.stringify(input), userId, queueName]
    );
  }

  async findOriginalImageTask(conversationId: string, messageId: string, userId: string): Promise<StoredTask | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM tasks WHERE user_id = $1 AND type = 'image.generate'
       AND input->>'conversationId' = $2 AND input->>'assistantMessageId' = $3
       ORDER BY created_at DESC LIMIT 1`,
      [userId, conversationId, messageId],
    );
    return rows[0] ?? null;
  }

  async getTask(id: string): Promise<StoredTask | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0] ?? null;
  }

  async updateTaskStatus(id: string, status: string): Promise<void> {
    await this.pool.query(
      "UPDATE tasks SET status = $1, updated_at = now() WHERE id = $2",
      [status, id]
    );
  }

  /**
   * Mark a task running and record which attempt this is (jobs v2 retries).
   * Terminal tasks require explicit recovery. Permitted automatic retries
   * stay pending, and stalled workers may reclaim running tasks. A false
   * means the worker must skip execution.
   */
  async markTaskRunning(id: string, attempts: number): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE tasks SET status = 'running', attempts = $2, stage = NULL, error = NULL, error_code = NULL, updated_at = now()
       WHERE id = $1 AND status IN ('pending','running')`,
      [id, attempts]
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * markTaskRunning with a per-owner queue cap. Only rows still active in
   * the caller's BullMQ queue count, so an orphaned running row cannot block the owner.
   * The owner lock makes the check and the claim one step across workers.
   */
  async claimTaskWithinOwnerLimit(
    id: string, attempts: number, userId: string, readLiveIds: () => Promise<string[]>, limit: number,
  ): Promise<"claimed" | "busy" | "stopped"> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`task-owner:${userId}`]);
      // Read Redis after taking the owner lock. An earlier snapshot can omit a job that has just claimed the other slot.
      const liveIds = await readLiveIds();
      const busy = await client.query(
        `SELECT count(*)::int AS n FROM tasks WHERE user_id=$2 AND status='running' AND id<>$1 AND id::text=ANY($3::text[])`,
        [id, userId, liveIds]
      );
      if (busy.rows[0].n >= limit) {
        await client.query(`UPDATE tasks SET stage='排队中：同账号已有视频在制作', updated_at=now() WHERE id=$1 AND status='pending'`, [id]);
        await client.query("COMMIT");
        return "busy";
      }
      const { rowCount } = await client.query(
        `UPDATE tasks SET status = 'running', attempts = $2, stage = NULL, error = NULL, error_code = NULL, updated_at = now()
         WHERE id=$1 AND user_id=$3 AND status IN ('pending','running')`,
        [id, attempts, userId]
      );
      await client.query("COMMIT");
      return rowCount ? "claimed" : "stopped";
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  /** A configured BullMQ retry is still live, never a user-visible failure. */
  async markTaskRetryPending(id: string, attempts: number): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET status = 'pending', stage = '等待自动重试', error = NULL, error_code = NULL, updated_at = now()
       WHERE id = $1 AND status = 'running' AND attempts = $2`,
      [id, attempts]
    );
  }

  /** Current status of a task row (workers poll this to observe cross-process cancellation). */
  async getTaskStatus(id: string): Promise<string | null> {
    const { rows } = await this.pool.query(
      "SELECT status FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0]?.status ?? null;
  }

  /** Cancel a task if it hasn't already reached a terminal state. Returns whether a row changed. */
  async cancelTask(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "UPDATE tasks SET status = 'cancelled', stage = '已请求取消', updated_at = now() WHERE id = $1 AND status IN ('pending','running')",
      [id]
    );
    return (rowCount ?? 0) > 0;
  }

  async getTaskVendorId(id: string): Promise<string | null> {
    const { rows } = await this.pool.query(
      "SELECT vendor_task_id FROM tasks WHERE id = $1",
      [id]
    );
    return rows[0]?.vendor_task_id ?? null;
  }

  /** Age triggers a queue diagnostic, not an execution failure. */
  async findStalePendingTasks(staleMs: number): Promise<StoredTask[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM tasks
       WHERE status = 'pending' AND attempts = 0
         AND queue_name = 'lot-tasks'
         AND created_at < now() - make_interval(secs => $1::double precision / 1000)
       ORDER BY updated_at, id LIMIT 100`,
      [staleMs]
    );
    return rows as StoredTask[];
  }

  async setPendingTaskDiagnostic(id: string, stage: string): Promise<void> {
    await this.pool.query(`UPDATE tasks SET stage=$2, updated_at=now()
      WHERE id=$1 AND status='pending' AND attempts=0`, [id, stage]);
  }

  /**
   * A NULL vendor ID is unclaimed. The empty string records a committed intent
   * until we receive a nonempty vendor ID. Never reset this on worker restart.
   */
  async claimChatVideoSubmission(id: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE tasks SET vendor_task_id = '', updated_at = now()
       WHERE id = $1 AND user_id = $2 AND type = 'video.generate' AND status = 'running'
         AND input @> '{"chatGeneration":true}' AND vendor_task_id IS NULL`,
      [id, userId]
    );
    return rowCount === 1;
  }

  async setTaskVendorId(id: string, vendorTaskId: string): Promise<void> {
    await this.pool.query(
      "UPDATE tasks SET vendor_task_id = $1, updated_at = now() WHERE id = $2",
      [vendorTaskId, id]
    );
  }

  /** Progress of a render that is resumed and runs clips in parallel: a lower value (a clip
   * restarting, a vendor reporting less) never moves the shown bar back. */
  async raiseTaskProgress(id: string, progress: number, stage: string): Promise<void> {
    await this.pool.query(
      "UPDATE tasks SET progress = GREATEST(COALESCE(progress, 0), $1), stage = $3, updated_at = now() WHERE id = $2",
      [progress, id, stage]
    );
  }

  async updateTaskProgress(id: string, progress: number, stage?: string): Promise<void> {
    if (stage === undefined) {
      await this.pool.query(
        "UPDATE tasks SET progress = $1, updated_at = now() WHERE id = $2",
        [progress, id]
      );
    } else {
      await this.pool.query(
        "UPDATE tasks SET progress = $1, stage = $3, updated_at = now() WHERE id = $2",
        [progress, id, stage]
      );
    }
  }

  // Success/failure only apply to live tasks: 'cancelled' (and any other
  // terminal state) must survive a slower worker finishing after the cancel.
  async setTaskResult(id: string, output: unknown): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET output = $1, status = 'succeeded', progress = 100, updated_at = now()
       WHERE id = $2 AND status IN ('pending','running')`,
      [JSON.stringify(output), id]
    );
  }

  /** `errorCode` is always written, so a later failure never shows an earlier cause. */
  async setTaskError(id: string, error: string, errorCode?: string): Promise<void> {
    await this.pool.query(
      `WITH failed AS (
         UPDATE tasks SET error = $1, error_code = $3, status = 'failed', updated_at = now()
         WHERE id = $2 AND status IN ('pending','running') RETURNING id, input, user_id
       )
       UPDATE messages m SET status = 'failed', metadata = m.metadata || jsonb_build_object('status', 'failed', 'error', '生成任务失败')
       FROM failed f, conversations c
       WHERE m.id::text = f.input->>'assistantMessageId' AND m.conversation_id::text = f.input->>'conversationId'
         AND m.conversation_id = c.id AND c.user_id = f.user_id
         AND m.metadata @> '{"chatGeneration":true}' AND m.metadata->>'taskId' = f.id::text AND m.status = 'generating'`,
      [error, id, errorCode ?? null]
    );
  }
}

function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`unsafe sql identifier: ${name}`);
  }
  return `"${name}"`;
}

async function reassignUserColumn(
  client: pg.PoolClient,
  table: string,
  column: string,
  fromUserId: string,
  toUserId: string
): Promise<void> {
  const tableIdent = quoteIdent(table);
  const columnIdent = quoteIdent(column);
  try {
    await client.query(
      `UPDATE ${tableIdent} SET ${columnIdent} = $1 WHERE ${columnIdent} = $2`,
      [toUserId, fromUserId]
    );
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err;
    const { rows } = await client.query(
      `SELECT ctid FROM ${tableIdent} WHERE ${columnIdent} = $1`,
      [fromUserId]
    );
    for (const row of rows as Array<{ ctid: unknown }>) {
      try {
        await client.query(
          `UPDATE ${tableIdent} SET ${columnIdent} = $1 WHERE ctid = $2`,
          [toUserId, row.ctid]
        );
      } catch (inner) {
        if ((inner as { code?: string }).code !== "23505") throw inner;
      }
    }
    await client.query(`DELETE FROM ${tableIdent} WHERE ${columnIdent} = $1`, [fromUserId]);
  }
}
