import type { Migration } from "../migration-runner.js";

export const comicDramaLibraryDeletion: Migration = {
  version: 114,
  name: "comic-drama-library-deletion",
  async up(client) {
    await client.query(`
      ALTER TABLE lot_comic_drama.cd_characters ADD COLUMN deleted_at TIMESTAMPTZ,
        ADD CONSTRAINT cd_characters_deleted_requires_archive CHECK (deleted_at IS NULL OR archived_at IS NOT NULL);
      ALTER TABLE lot_comic_drama.cd_voices ADD COLUMN deleted_at TIMESTAMPTZ,
        ADD CONSTRAINT cd_voices_deleted_requires_archive CHECK (deleted_at IS NULL OR archived_at IS NOT NULL);
    `);
  },
};
