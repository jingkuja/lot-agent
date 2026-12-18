import { expect, it } from "vitest";
import { SecretBox } from "../auth/secret-box.js";
import { DB } from "../db/database.js";
import { SqliteModelSettingsRepository } from "./repository.js";
import type { ModelProviderRecord } from "./types.js";

it("persists encrypted provider credentials, JSON settings and atomic default bindings in SQLite", async () => {
  const db = new DB({ path: ":memory:" });
  try {
    await db.migrate();
    const secrets = new SecretBox("30".repeat(32));
    const repo = new SqliteModelSettingsRepository(db.pool, secrets);
    const provider: ModelProviderRecord = {
      id: "sample", category: "video", kind: "custom", presetId: null, displayName: "Sample", protocol: "volcengine-seedance",
      baseUrl: "https://example.com", apiKey: "demo-api", extraSecrets: { accessKey: "demo-access", secretKey: "demo-secret" },
      retryPolicy: "none", models: [{ id: "demo-model", enabled: true }], enabled: true, settings: { volcAssetEnabled: true }, sortOrder: 7,
    };
    expect(await repo.createProvider(provider)).toMatchObject(provider);
    const { rows: [raw] } = await db.pool.query("SELECT api_key_encrypted,extra_secrets_encrypted FROM model_providers");
    expect(raw.api_key_encrypted).toMatch(/^enc:v1:/);
    expect(raw.extra_secrets_encrypted).toMatch(/^enc:v1:/);
    expect(await repo.listProviders("image")).toEqual([]);
    await repo.upsertProvider({ ...provider, enabled: false });
    expect(await repo.getProvider(provider.id)).toMatchObject({ ...provider, enabled: false });
    const entry = { scene: "video_default" as const, providerId: provider.id, modelId: "demo-model" };
    await repo.setDefaults([entry]);
    await expect(repo.setDefaults([{ ...entry, providerId: null }, { ...entry, providerId: "missing" }])).rejects.toThrow();
    expect(await repo.listDefaults()).toEqual([entry]);
    expect(await repo.deleteProvider(provider.id)).toBe(true);
    expect(await repo.listDefaults()).toEqual([{ ...entry, providerId: null }]);
  } finally {
    await db.close();
  }
});
