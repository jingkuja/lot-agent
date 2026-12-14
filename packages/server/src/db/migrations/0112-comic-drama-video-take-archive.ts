import type { Migration } from "../migration-runner.js";

export const comicDramaVideoTakeArchive: Migration = {
  version: 112,
  name: "comic-drama-video-take-archive",
  async up(client) {
    await client.query(`
      DO $$
      DECLARE
        c_name TEXT;
      BEGIN
        SELECT con.conname INTO c_name
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE nsp.nspname = 'lot_comic_drama'
          AND rel.relname = 'cd_takes'
          AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) LIKE '%media_id IS NOT NULL%';
        IF c_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE lot_comic_drama.cd_takes DROP CONSTRAINT %I', c_name);
        END IF;
      END $$;

      ALTER TABLE lot_comic_drama.cd_takes
        ADD COLUMN archived_at TIMESTAMPTZ,
        ADD COLUMN deleted_at TIMESTAMPTZ,
        ADD COLUMN deleted_storage_key TEXT,
        ADD CONSTRAINT cd_takes_ready_media_check
          CHECK ((status = 'ready' AND deleted_at IS NULL) = (media_id IS NOT NULL)),
        ADD CONSTRAINT cd_takes_deleted_archived_check
          CHECK (deleted_at IS NULL OR archived_at IS NOT NULL),
        ADD CONSTRAINT cd_takes_deleted_storage_key_check
          CHECK (deleted_storage_key IS NULL OR deleted_at IS NOT NULL);

      CREATE INDEX cd_take_video_archived
        ON lot_comic_drama.cd_takes(owner_id, archived_at DESC, id DESC)
        WHERE video_version IS NOT NULL AND archived_at IS NOT NULL AND deleted_at IS NULL;

      CREATE INDEX cd_take_file_cleanup
        ON lot_comic_drama.cd_takes(deleted_at, id)
        WHERE deleted_storage_key IS NOT NULL;
    `);
  },
};
