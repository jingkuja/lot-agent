import type { Migration } from "../migration-runner.js";

export const modelIdentity: Migration = {
  version: 120,
  name: "model-identity",
  async up(client) {
    // Match the bounds accepted by the model settings schemas.
    await client.query(`
      ALTER TABLE conversations ALTER COLUMN model TYPE VARCHAR(160), ALTER COLUMN provider TYPE VARCHAR(64);
      ALTER TABLE messages ALTER COLUMN model TYPE VARCHAR(160);
      ALTER TABLE traces ALTER COLUMN model TYPE VARCHAR(160), ALTER COLUMN provider TYPE VARCHAR(64);
      ALTER TABLE usage_logs ALTER COLUMN model_id TYPE VARCHAR(160);
    `);
  },
};
