import type pg from "pg";
import type { LLMRetryPolicy } from "@lot-agent/core";
import type { SecretBox } from "../auth/secret-box.js";
import type {
  ModelCategory,
  ModelDefaultBinding,
  ModelDefaultScene,
  ModelProtocol,
  ModelProviderRecord,
  ProviderExtraSecrets,
  ProviderModelEntry,
  ProviderSettings,
} from "./types.js";

export interface ModelSettingsRepository {
  listProviders(category?: ModelCategory): Promise<ModelProviderRecord[]>;
  getProvider(id: string): Promise<ModelProviderRecord | null>;
  createProvider(record: Omit<ModelProviderRecord, "createdAt" | "updatedAt">): Promise<ModelProviderRecord>;
  upsertProvider(record: Omit<ModelProviderRecord, "createdAt" | "updatedAt">): Promise<ModelProviderRecord>;
  deleteProvider(id: string): Promise<boolean>;
  listDefaults(): Promise<ModelDefaultBinding[]>;
  setDefaults(entries: ModelDefaultBinding[]): Promise<void>;
}

interface RawProviderRow {
  id: string;
  category: ModelCategory;
  kind: "preset" | "custom";
  preset_id: string | null;
  display_name: string;
  protocol: ModelProtocol;
  base_url: string;
  api_key_encrypted: string;
  extra_secrets_encrypted: string;
  retry_policy: LLMRetryPolicy;
  models: ProviderModelEntry[] | null;
  settings: ProviderSettings | null;
  enabled: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

export class PgModelSettingsRepository implements ModelSettingsRepository {
  constructor(
    private readonly pool: Pick<pg.Pool, "query" | "connect">,
    private readonly secretBox: Pick<SecretBox, "seal" | "open">,
  ) {}

  private decodeExtraSecrets(stored: string): ProviderExtraSecrets {
    if (!stored) return {};
    try {
      const opened = this.secretBox.open(stored);
      const parsed = JSON.parse(opened) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") return {};
      return {
        ...(typeof parsed.accessKey === "string" && parsed.accessKey ? { accessKey: parsed.accessKey } : {}),
        ...(typeof parsed.secretKey === "string" && parsed.secretKey ? { secretKey: parsed.secretKey } : {}),
      };
    } catch {
      return {};
    }
  }

  private encodeExtraSecrets(secrets: ProviderExtraSecrets): string {
    const clean: ProviderExtraSecrets = {
      ...(secrets.accessKey ? { accessKey: secrets.accessKey } : {}),
      ...(secrets.secretKey ? { secretKey: secrets.secretKey } : {}),
    };
    if (!clean.accessKey && !clean.secretKey) return "";
    return this.secretBox.seal(JSON.stringify(clean));
  }

  private toRecord(row: RawProviderRow): ModelProviderRecord {
    return {
      id: row.id,
      category: row.category,
      kind: row.kind,
      presetId: row.preset_id,
      displayName: row.display_name,
      protocol: row.protocol,
      baseUrl: row.base_url,
      apiKey: row.api_key_encrypted ? this.secretBox.open(row.api_key_encrypted) : "",
      extraSecrets: this.decodeExtraSecrets(row.extra_secrets_encrypted),
      retryPolicy: row.retry_policy,
      models: Array.isArray(row.models) ? row.models : [],
      settings: row.settings && typeof row.settings === "object" ? row.settings : {},
      enabled: Boolean(row.enabled),
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    };
  }

  async listProviders(category?: ModelCategory): Promise<ModelProviderRecord[]> {
    const sql = category
      ? "SELECT * FROM model_providers WHERE category = $1 ORDER BY sort_order ASC, created_at ASC, id ASC"
      : "SELECT * FROM model_providers ORDER BY sort_order ASC, created_at ASC, id ASC";
    const { rows } = await this.pool.query<RawProviderRow>(sql, category ? [category] : []);
    return rows.map((row) => this.toRecord(row));
  }

  async getProvider(id: string): Promise<ModelProviderRecord | null> {
    const { rows } = await this.pool.query<RawProviderRow>("SELECT * FROM model_providers WHERE id = $1", [id]);
    return rows[0] ? this.toRecord(rows[0]) : null;
  }

  async createProvider(record: Omit<ModelProviderRecord, "createdAt" | "updatedAt">): Promise<ModelProviderRecord> {
    const { rows } = await this.pool.query<RawProviderRow>(
      `INSERT INTO model_providers (
         id, category, kind, preset_id, display_name, protocol, base_url,
         api_key_encrypted, extra_secrets_encrypted, retry_policy, models, settings, enabled, sort_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14)
       RETURNING *`,
      [
        record.id,
        record.category,
        record.kind,
        record.presetId,
        record.displayName,
        record.protocol,
        record.baseUrl,
        record.apiKey ? this.secretBox.seal(record.apiKey) : "",
        this.encodeExtraSecrets(record.extraSecrets),
        record.retryPolicy,
        JSON.stringify(record.models),
        JSON.stringify(record.settings),
        record.enabled,
        record.sortOrder,
      ],
    );
    return this.toRecord(rows[0]);
  }

  async upsertProvider(record: Omit<ModelProviderRecord, "createdAt" | "updatedAt">): Promise<ModelProviderRecord> {
    const { rows } = await this.pool.query<RawProviderRow>(
      `INSERT INTO model_providers (
         id, category, kind, preset_id, display_name, protocol, base_url,
         api_key_encrypted, extra_secrets_encrypted, retry_policy, models, settings, enabled, sort_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14)
       ON CONFLICT (id) DO UPDATE SET
         category = EXCLUDED.category,
         kind = EXCLUDED.kind,
         preset_id = EXCLUDED.preset_id,
         display_name = EXCLUDED.display_name,
         protocol = EXCLUDED.protocol,
         base_url = EXCLUDED.base_url,
         api_key_encrypted = EXCLUDED.api_key_encrypted,
         extra_secrets_encrypted = EXCLUDED.extra_secrets_encrypted,
         retry_policy = EXCLUDED.retry_policy,
         models = EXCLUDED.models,
         settings = EXCLUDED.settings,
         enabled = EXCLUDED.enabled,
         sort_order = EXCLUDED.sort_order,
         updated_at = now()
       RETURNING *`,
      [
        record.id,
        record.category,
        record.kind,
        record.presetId,
        record.displayName,
        record.protocol,
        record.baseUrl,
        record.apiKey ? this.secretBox.seal(record.apiKey) : "",
        this.encodeExtraSecrets(record.extraSecrets),
        record.retryPolicy,
        JSON.stringify(record.models),
        JSON.stringify(record.settings),
        record.enabled,
        record.sortOrder,
      ],
    );
    return this.toRecord(rows[0]);
  }

  async deleteProvider(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query("DELETE FROM model_providers WHERE id = $1", [id]);
    return (rowCount ?? 0) > 0;
  }

  async listDefaults(): Promise<ModelDefaultBinding[]> {
    const { rows } = await this.pool.query<{ scene: ModelDefaultScene; provider_id: string | null; model_id: string }>(
      "SELECT scene, provider_id, model_id FROM model_defaults",
    );
    return rows.map((row) => ({
      scene: row.scene,
      providerId: row.provider_id,
      modelId: row.model_id,
    }));
  }

  async setDefaults(entries: ModelDefaultBinding[]): Promise<void> {
    if (!entries.length) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const entry of entries) {
        if (!entry.providerId) {
          await client.query("DELETE FROM model_defaults WHERE scene = $1", [entry.scene]);
          continue;
        }
        await client.query(
          `INSERT INTO model_defaults (scene, provider_id, model_id, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (scene) DO UPDATE SET
             provider_id = EXCLUDED.provider_id,
             model_id = EXCLUDED.model_id,
             updated_at = now()`,
          [entry.scene, entry.providerId, entry.modelId],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
