import type { Migration } from "../migration-runner.js";

export const comicDramaMaterialDrama: Migration = {
  version: 115,
  name: "comic-drama-material-drama",
  async up(client) {
    await client.query(`
      ALTER TABLE lot_comic_drama.cd_materials
        ADD COLUMN drama_id UUID;

      ALTER TABLE lot_comic_drama.cd_materials
        ADD CONSTRAINT cd_materials_drama_fk
          FOREIGN KEY (owner_id, drama_id)
          REFERENCES lot_comic_drama.cd_dramas(owner_id, id);

      CREATE INDEX cd_materials_owner_drama_idx
        ON lot_comic_drama.cd_materials(owner_id, drama_id, kind, updated_at DESC, id)
        WHERE drama_id IS NOT NULL;
    `);
  },
};
