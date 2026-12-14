import type { Migration } from "../migration-runner.js";

export const comicDramaTemporaryVoices: Migration = {
  version: 116,
  name: "comic-drama-temporary-voices",
  async up(client) {
    await client.query(`ALTER TABLE lot_comic_drama.cd_voices ADD COLUMN temporary BOOLEAN NOT NULL DEFAULT false`);
  },
};
