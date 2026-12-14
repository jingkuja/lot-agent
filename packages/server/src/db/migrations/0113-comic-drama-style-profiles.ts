import type { Migration } from "../migration-runner.js";

export const comicDramaStyleProfiles: Migration = {
  version: 113,
  name: "comic-drama-style-profiles",
  async up(client) {
    await client.query(`
      ALTER TABLE lot_comic_drama.cd_dramas
        ADD COLUMN style_profile JSONB,
        ADD COLUMN style_reference_media_id UUID,
        ADD CONSTRAINT cd_dramas_style_ref_fk
          FOREIGN KEY (owner_id, style_reference_media_id)
          REFERENCES lot_comic_drama.cd_media(owner_id, id)
          ON DELETE SET NULL (style_reference_media_id);

      ALTER TABLE lot_comic_drama.cd_series
        ADD COLUMN style_profile JSONB,
        ADD COLUMN style_reference_media_id UUID,
        ADD CONSTRAINT cd_series_style_ref_fk
          FOREIGN KEY (owner_id, style_reference_media_id)
          REFERENCES lot_comic_drama.cd_media(owner_id, id)
          ON DELETE SET NULL (style_reference_media_id);

      CREATE TABLE lot_comic_drama.cd_custom_styles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        style_profile JSONB NOT NULL,
        reference_media_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
        archived_at TIMESTAMPTZ,
        UNIQUE (owner_id, id),
        FOREIGN KEY (owner_id, reference_media_id)
          REFERENCES lot_comic_drama.cd_media(owner_id, id)
          ON DELETE SET NULL (reference_media_id)
      );

      CREATE INDEX cd_custom_styles_owner_idx
        ON lot_comic_drama.cd_custom_styles(owner_id, updated_at DESC, id DESC)
        WHERE archived_at IS NULL;

      CREATE INDEX cd_dramas_style_ref_idx
        ON lot_comic_drama.cd_dramas(owner_id, style_reference_media_id)
        WHERE style_reference_media_id IS NOT NULL;

      CREATE INDEX cd_series_style_ref_idx
        ON lot_comic_drama.cd_series(owner_id, style_reference_media_id)
        WHERE style_reference_media_id IS NOT NULL;
    `);
  },
};
