import type { Migration } from "../migration-runner.js";

export const chatSubmissionKey: Migration = {
  version: 119,
  name: "chat-submission-key",
  async up(client) {
    await client.query(`
      CREATE UNIQUE INDEX messages_chat_submission_key
        ON messages (conversation_id, (metadata->>'chatSubmissionKey'))
        WHERE metadata ? 'chatSubmissionKey'
    `);
  },
};
