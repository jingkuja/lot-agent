import type { SqliteDatabase } from "../sqlite.js";
import type { Migration } from "../migration-runner.js";

export const sqliteBaseline: Migration<SqliteDatabase> = {
  version: 121,
  name: "sqlite-baseline",
  async up(client) {
    await client.exec(`
    CREATE TABLE users (
      external_user_id INTEGER UNIQUE, username TEXT, api_key TEXT, api_keys TEXT, phone TEXT,
      wechat_openid TEXT UNIQUE, wechat_unionid TEXT, managed_token_id INTEGER, managed_api_key TEXT,
      credential_version INTEGER NOT NULL DEFAULT 0, managed_key_status TEXT, managed_key_provisioned_at TEXT,
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      email TEXT UNIQUE,
      name TEXT,
      created_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE sessions (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL DEFAULT (now()),
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE conversation_projects (
      id TEXT NOT NULL PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (now()),
      UNIQUE (id, user_id)
    );
    CREATE TABLE conversations (
      user_id TEXT NOT NULL DEFAULT 'default', project_id TEXT, channel TEXT,
      active_run_id TEXT, run_started_at TEXT, next_seq INTEGER NOT NULL DEFAULT 0,
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      title TEXT NOT NULL DEFAULT '新对话',
      model TEXT,
      provider TEXT,
      system_prompt TEXT,
      agent_id TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL DEFAULT 'active',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now()),
      FOREIGN KEY(project_id, user_id) REFERENCES conversation_projects(id, user_id) ON UPDATE CASCADE
    );
    CREATE TABLE messages (
      seq INTEGER NOT NULL,
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'system')),
      content TEXT NOT NULL DEFAULT '',
      tool_call_id TEXT,
      token_count INTEGER,
      model TEXT,
      latency_ms INTEGER,
      status TEXT NOT NULL DEFAULT 'completed',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (now()),
      UNIQUE(conversation_id, seq)
    );

    CREATE INDEX conversations_owner ON conversations(user_id, status, updated_at DESC, id DESC);
    CREATE UNIQUE INDEX conversations_feishu_owner ON conversations(user_id) WHERE channel='feishu';
    CREATE UNIQUE INDEX messages_chat_submission_key ON messages(conversation_id, metadata->>'chatSubmissionKey');
    CREATE UNIQUE INDEX messages_image_request ON messages(conversation_id, metadata->>'requestId')
      WHERE role='assistant' AND metadata->>'kind'='generation' AND metadata->>'mediaType'='image';
    CREATE TRIGGER messages_updated AFTER INSERT ON messages BEGIN
      UPDATE conversations SET updated_at=now() WHERE id=NEW.conversation_id;
    END;

    CREATE TABLE message_tool_calls (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      tool_call_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      tool_input TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE message_ratings (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE UNIQUE,
      rating INTEGER NOT NULL CHECK (rating IN (1, -1)),
      feedback TEXT,
      created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE traces (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      model TEXT,
      provider TEXT,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      total_latency_ms INTEGER,
      status TEXT NOT NULL DEFAULT 'ok',
      error_message TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE spans (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      trace_id TEXT NOT NULL REFERENCES traces(id) ON DELETE CASCADE,
      parent_span_id TEXT REFERENCES spans(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      attributes TEXT NOT NULL DEFAULT '{}',
      events TEXT NOT NULL DEFAULT '[]',
      start_time TEXT NOT NULL,
      end_time TEXT
    );

    CREATE INDEX calls_message ON message_tool_calls(message_id);
    CREATE INDEX traces_conversation ON traces(conversation_id, created_at DESC);
    CREATE INDEX spans_trace ON spans(trace_id, start_time);

    CREATE TABLE agent_runs (
      id TEXT NOT NULL PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      source_message_id TEXT,
      goal TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      state TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL DEFAULT (now()),
      finished_at TEXT
    );
    CREATE INDEX agent_runs_conversation_idx ON agent_runs(conversation_id, started_at DESC);
    CREATE TABLE agent_steps (
      id TEXT NOT NULL PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      iteration INTEGER NOT NULL,
      tool_call_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      effect TEXT NOT NULL CHECK (effect IN ('read','write','interaction')),
      input TEXT NOT NULL,
      input_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','unknown_outcome')),
      result TEXT,
      started_at TEXT NOT NULL DEFAULT (now()),
      finished_at TEXT,
      UNIQUE(run_id, iteration, tool_call_id)
    );
    CREATE INDEX agent_steps_unresolved_idx ON agent_steps(tool_name, input_hash)
      WHERE effect = 'write' AND status IN ('running','unknown_outcome');

    CREATE TABLE tasks (
      vendor_task_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, stage TEXT, error_code TEXT,
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      progress INTEGER NOT NULL DEFAULT 0,
      input TEXT NOT NULL DEFAULT '{}',
      output TEXT,
      error TEXT,
      user_id TEXT NOT NULL DEFAULT 'default',
      created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now())
    );

    CREATE INDEX tasks_pending ON tasks(status, type, created_at);
    CREATE TABLE image_call_receipts (
      task_id TEXT NOT NULL REFERENCES tasks(id), user_id TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot>=0),
      fingerprint TEXT NOT NULL, claim_id TEXT NOT NULL, gateway_request_id TEXT,
      state TEXT NOT NULL CHECK(state IN ('submitting','submitted','completed','failed','unknown')),
      vendor_id TEXT, result TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now()), PRIMARY KEY(task_id, slot)
    );
    CREATE TABLE generation_cache (key TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE user_memory (
      user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (now()), updated_at TEXT NOT NULL DEFAULT (now()), PRIMARY KEY(user_id, key)
    );

    CREATE TABLE assets (
      original_name TEXT, share_token TEXT UNIQUE, share_title TEXT, is_private INTEGER NOT NULL DEFAULT 0,
      material_purpose TEXT NOT NULL DEFAULT 'output' CHECK(material_purpose IN ('output','dependency','version')),
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL DEFAULT 'default',
      type TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      url TEXT NOT NULL,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      width INTEGER,
      height INTEGER,
      duration_sec REAL,
      created_at TEXT NOT NULL DEFAULT (now())
    );

    CREATE INDEX assets_key ON assets(storage_key, user_id);
    CREATE INDEX assets_owner ON assets(user_id, created_at DESC);
    CREATE TABLE generation_asset_references (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES assets(id), role TEXT NOT NULL CHECK(role IN ('output','dependency')),
      PRIMARY KEY(message_id,asset_id,role)
    );
    CREATE INDEX generation_asset_references_asset ON generation_asset_references(asset_id,role);

    CREATE TABLE volc_asset_groups (
      owner_id TEXT NOT NULL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      remote_id TEXT,
      creating INTEGER NOT NULL DEFAULT false,
      check_requested INTEGER NOT NULL DEFAULT true,
      run_after TEXT NOT NULL DEFAULT (now())
    );

    CREATE TABLE volc_assets (
      asset_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      group_id TEXT,
      remote_id TEXT,
      state TEXT NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'creating', 'processing', 'active', 'failed')),
      deleted INTEGER NOT NULL DEFAULT false,
      run_after TEXT NOT NULL DEFAULT (now()),
      PRIMARY KEY (asset_id, owner_id)
    );

    CREATE INDEX volc_assets_pending_idx ON volc_assets (run_after, owner_id)
      WHERE deleted OR state NOT IN ('active', 'failed');
    CREATE INDEX volc_assets_remote_id_idx ON volc_assets (remote_id) WHERE remote_id IS NOT NULL;
    CREATE INDEX volc_asset_groups_pending_idx ON volc_asset_groups (run_after) WHERE check_requested;

    CREATE TABLE usage_logs (
      idempotency_key TEXT,
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      user_id TEXT NOT NULL DEFAULT 'default',
      task_id TEXT,
      model_id TEXT NOT NULL,
      model_type TEXT NOT NULL,
      input_count INTEGER NOT NULL DEFAULT 0,
      output_count INTEGER NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (now())
    );

    CREATE INDEX usage_owner ON usage_logs(user_id, created_at DESC);
    CREATE UNIQUE INDEX usage_dedup ON usage_logs(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE user_balance (
      user_id TEXT NOT NULL PRIMARY KEY,
      balance REAL NOT NULL DEFAULT 0,
      daily_limit REAL,
      monthly_limit REAL,
      created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE review_logs (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      user_id TEXT NOT NULL,
      task_id TEXT,
      content_type TEXT NOT NULL,
      verdict TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE platform_accounts (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      access_token TEXT NOT NULL,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (now()),
      UNIQUE (user_id, platform)
    );
    CREATE TABLE publish_records (
      id TEXT NOT NULL PRIMARY KEY DEFAULT (uuid()),
      user_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'published',
      published_url TEXT,
      created_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE TABLE user_agents (
      user_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      sort_order REAL NOT NULL DEFAULT 0,
      installed_at TEXT NOT NULL DEFAULT (now()),
      PRIMARY KEY (user_id, agent_id)
    );

    CREATE TABLE model_providers (
      id TEXT NOT NULL PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('llm', 'image', 'video')),
      kind TEXT NOT NULL CHECK (kind IN ('preset', 'custom')),
      preset_id TEXT,
      display_name TEXT NOT NULL,
      protocol TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      api_key_encrypted TEXT NOT NULL DEFAULT '',
      extra_secrets_encrypted TEXT NOT NULL DEFAULT '',
      retry_policy TEXT NOT NULL DEFAULT 'default' CHECK (retry_policy IN ('default', 'none', 'conservative')),
      models TEXT NOT NULL DEFAULT '[]',
      settings TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT true,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (now()),
      updated_at TEXT NOT NULL DEFAULT (now())
    );
    CREATE INDEX idx_model_providers_category
      ON model_providers (category, sort_order, created_at);

    CREATE TABLE model_defaults (
      scene TEXT NOT NULL PRIMARY KEY,
      provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
      model_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (now())
    );

    CREATE TABLE feishu_connections (
      app_secret TEXT, user_id TEXT NOT NULL PRIMARY KEY, app_id TEXT NOT NULL, open_id TEXT NOT NULL,
      tenant_key TEXT NOT NULL, name TEXT NOT NULL,
      access_token TEXT NOT NULL, refresh_token TEXT NOT NULL, expires_at REAL NOT NULL,
      scopes TEXT NOT NULL, revision TEXT NOT NULL,
      UNIQUE(app_id, tenant_key, open_id)
    );
    CREATE TABLE feishu_oauth_states (
      state_hash TEXT NOT NULL PRIMARY KEY, user_id TEXT NOT NULL,
      verifier TEXT NOT NULL, app_id TEXT NOT NULL, expires_at TEXT NOT NULL
    );
    CREATE INDEX feishu_oauth_owner ON feishu_oauth_states(user_id);
    CREATE TABLE feishu_contacts (
      user_id TEXT NOT NULL, alias TEXT NOT NULL, open_id TEXT NOT NULL,
      PRIMARY KEY(user_id, alias)
    );
    CREATE TABLE feishu_sends (
      user_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sending','sent','failed','unknown')),
      message_id TEXT, created_at TEXT NOT NULL DEFAULT (now()),
      PRIMARY KEY(user_id, request_id)
    );
    CREATE TABLE feishu_inbox (
      message_id TEXT NOT NULL PRIMARY KEY, user_id TEXT NOT NULL, revision TEXT NOT NULL,
      text TEXT NOT NULL, chat_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT (now()),
      started_at TEXT, conversation_id TEXT REFERENCES conversations(id),
      user_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL, result_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      run_id TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX feishu_inbox_pending ON feishu_inbox(created_at) WHERE status='pending';
    CREATE INDEX feishu_inbox_owner ON feishu_inbox(user_id,created_at DESC);

    CREATE TABLE feishu_setups (
      user_id TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      phase TEXT NOT NULL, data TEXT NOT NULL, expires_at REAL NOT NULL,
      poll_after REAL NOT NULL, interval INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX feishu_inbox_one_running ON feishu_inbox(user_id) WHERE status='running';
    `);
    // Rebuild references atomically when a card changes. An old output can still be visible via another card.
    for (const event of ["INSERT", "UPDATE OF metadata"]) {
      const suffix = event === "INSERT" ? "insert" : "update";
      await client.exec(`
        CREATE TRIGGER sync_references_${suffix} AFTER ${event} ON messages BEGIN
          UPDATE assets SET material_purpose='version' WHERE type='image' AND material_purpose='output' AND id IN (
            SELECT asset_id FROM generation_asset_references WHERE message_id=NEW.id AND role='output'
          );
          DELETE FROM generation_asset_references WHERE message_id=NEW.id;
          INSERT INTO generation_asset_references(message_id,asset_id,role)
            SELECT DISTINCT NEW.id,a.id,r.role FROM (
              SELECT value->>'url' AS url,'output' AS role FROM json_each(NEW.metadata,'$.assets') WHERE type='object'
              UNION ALL SELECT value->>'url','output' FROM json_each(NEW.metadata,'$.composites') WHERE type='object'
              UNION ALL SELECT value->>'$.background.url','dependency' FROM json_each(NEW.metadata,'$.posters') WHERE type='object'
              UNION ALL SELECT value->>'url','dependency' FROM json_each(NEW.metadata,'$.whiteOriginals') WHERE type='object'
              UNION ALL SELECT value,'dependency' FROM json_each(NEW.metadata,'$.composedFrom.urls')
            ) r JOIN assets a ON a.storage_key=storage_key(r.url)
            JOIN conversations c ON c.id=NEW.conversation_id AND a.user_id=c.user_id;
          UPDATE assets SET material_purpose='dependency' WHERE type='image' AND material_purpose='output' AND id IN (
            SELECT asset_id FROM generation_asset_references WHERE message_id=NEW.id AND role='dependency'
          );
        END;
      `);
    }

    const remove = "UPDATE volc_assets SET deleted=true,run_after=now() WHERE asset_id=OLD.id AND owner_id=OLD.user_id;";
    const upload = `INSERT INTO volc_assets(asset_id,owner_id)
      SELECT NEW.id,NEW.user_id WHERE NEW.type='upload' AND
        (NEW.mime LIKE 'image/%' OR NEW.mime LIKE 'video/%' OR NEW.mime LIKE 'audio/%')
      ON CONFLICT(asset_id,owner_id) DO UPDATE SET deleted=false,run_after=now();`;
    await client.exec(`
      CREATE TRIGGER volc_upload AFTER INSERT ON assets BEGIN ${upload} END;
      CREATE TRIGGER volc_delete AFTER DELETE ON assets BEGIN ${remove} END;
      CREATE TRIGGER volc_transfer AFTER UPDATE OF user_id ON assets
        WHEN OLD.user_id<>NEW.user_id BEGIN ${remove} ${upload} END;
    `);
  },
};
