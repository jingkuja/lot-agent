import type { Migration } from "../migration-runner.js";

export const modelSettings: Migration = {
  version: 117,
  name: "model-settings",
  async up(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS model_providers (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('llm', 'image', 'video', 'audio')),
        kind TEXT NOT NULL CHECK (kind IN ('preset', 'custom')),
        preset_id TEXT,
        display_name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        base_url TEXT NOT NULL DEFAULT '',
        api_key_encrypted TEXT NOT NULL DEFAULT '',
        extra_secrets_encrypted TEXT NOT NULL DEFAULT '',
        retry_policy TEXT NOT NULL DEFAULT 'default' CHECK (retry_policy IN ('default', 'none', 'conservative')),
        models JSONB NOT NULL DEFAULT '[]'::jsonb,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        enabled BOOLEAN NOT NULL DEFAULT true,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_model_providers_category
        ON model_providers (category, sort_order, created_at);

      CREATE TABLE IF NOT EXISTS model_defaults (
        scene TEXT PRIMARY KEY,
        provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
        model_id TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  },
};
