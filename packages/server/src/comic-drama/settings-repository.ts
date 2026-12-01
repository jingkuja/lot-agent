import type { Pool } from "pg";
import {
  comicUserPreferencesSchema, type ComicCustomStyle, type ComicCustomStyleInput, type ComicCustomStyleUpdate,
  type ComicMedia, type ComicStylePreset, type ComicStyleProfile, type ComicUserPreferences, type ComicUserSettings,
  type StoredComicMedia,
} from "@lot-agent/core/comic-drama";
import { assertComicDramaCompliance } from "./compliance.js";
import { requireComicChoice } from "./dictionary.js";
import { ComicLibraryError, libraryMissing, libraryTransaction, type ComicQuery } from "./library-db.js";
import { insertComicMedia } from "./library-repository.js";

const cd = "lot_comic_drama";
const mediaJson = `jsonb_build_object('id',m.id,'mime',m.mime,'sizeBytes',m.size_bytes,'width',m.width,'height',m.height,
  'durationMs',m.duration_ms,'hasThumbnail',m.thumbnail_key IS NOT NULL)`;

type CustomStyleRow = {
  id: string;
  name: string;
  description: string;
  styleProfile: ComicStyleProfile;
  referenceMediaId: string | null;
  referenceMedia: ComicMedia | null;
  archived: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const customStyleSelect = `SELECT c.id, c.name, c.description, c.style_profile AS "styleProfile",
  c.reference_media_id AS "referenceMediaId",
  CASE WHEN m.id IS NOT NULL THEN ${mediaJson} ELSE NULL END AS "referenceMedia",
  (c.archived_at IS NOT NULL) AS archived,
  c.created_at AS "createdAt", c.updated_at AS "updatedAt"
  FROM ${cd}.cd_custom_styles c
  LEFT JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (c.owner_id, c.reference_media_id)`;

function toCustomStyle(row: CustomStyleRow): ComicCustomStyle {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function normalizeCustomStyleProfile(input: ComicCustomStyleInput): ComicStyleProfile {
  const base = input.styleProfile ?? { mode: "custom" as const };
  const desc = (input.description || base.customDescription || "").trim();
  return {
    ...base,
    mode: "custom",
    presetKey: null,
    comboKey: null,
    ...(desc ? { customDescription: desc } : {}),
  };
}

async function assertImageMediaOwned(db: ComicQuery, owner: string, mediaId: string) {
  const { rows: [media] } = await db.query<{ id: string; mime: string }>(
    `SELECT id, mime FROM ${cd}.cd_media WHERE owner_id=$1 AND id=$2`, [owner, mediaId],
  );
  if (!media) libraryMissing();
  if (media.mime !== "image/jpeg" && media.mime !== "image/png" && media.mime !== "image/webp") {
    throw new ComicLibraryError("UNSUPPORTED_MEDIA", 415);
  }
}

export class PgComicSettings {
  constructor(private readonly pool: Pool) {}

  async getPreferences(owner: string, db: ComicQuery = this.pool): Promise<ComicUserPreferences> {
    const { rows } = await db.query<{ preferences: unknown }>(
      `SELECT preferences FROM ${cd}.cd_user_state WHERE owner_id=$1`, [owner],
    );
    // `.strip()` deliberately ignores preferences written by older versions,
    // including the removed user-selectable director text model.
    const parsed = comicUserPreferencesSchema.safeParse(rows[0]?.preferences ?? {});
    if (!parsed.success) return {};
    const { defaultImageModel, defaultVideoModel } = parsed.data;
    return { defaultImageModel, defaultVideoModel };
  }

  async updatePreferences(owner: string, patch: ComicUserPreferences): Promise<ComicUserPreferences> {
    const { defaultImageModel, defaultVideoModel } = patch;
    const { rows: [row] } = await this.pool.query<{ preferences: ComicUserPreferences }>(
      `INSERT INTO ${cd}.cd_user_state AS s(owner_id, preferences) VALUES($1, $2)
       ON CONFLICT (owner_id) DO UPDATE SET preferences = (s.preferences - 'defaultTextModel') || excluded.preferences
       RETURNING preferences`,
      [owner, { defaultImageModel, defaultVideoModel }],
    );
    return row.preferences;
  }

  async listStylePresets(owner: string): Promise<ComicStylePreset[]> {
    const { rows } = await this.pool.query<{ styleKey: string; mediaId: string; media: ComicMedia; updatedAt: Date }>(
      `SELECT p.style_key AS "styleKey", p.media_id AS "mediaId", ${mediaJson} AS media, p.updated_at AS "updatedAt"
       FROM ${cd}.cd_style_presets p
       JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (p.owner_id, p.media_id)
       WHERE p.owner_id=$1 ORDER BY p.style_key`,
      [owner],
    );
    return rows.map(row => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  }

  async getStylePreset(owner: string, styleKey: string, db: ComicQuery = this.pool): Promise<ComicStylePreset | null> {
    const { rows } = await db.query<{ styleKey: string; mediaId: string; media: ComicMedia; updatedAt: Date }>(
      `SELECT p.style_key AS "styleKey", p.media_id AS "mediaId", ${mediaJson} AS media, p.updated_at AS "updatedAt"
       FROM ${cd}.cd_style_presets p
       JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (p.owner_id, p.media_id)
       WHERE p.owner_id=$1 AND p.style_key=$2`,
      [owner, styleKey],
    );
    return rows[0] ? { ...rows[0], updatedAt: rows[0].updatedAt.toISOString() } : null;
  }

  async bindStylePreset(owner: string, styleKey: string, mediaId: string): Promise<ComicStylePreset> {
    return libraryTransaction(this.pool, async db => {
      await requireComicChoice(db, owner, "style", styleKey);
      await assertImageMediaOwned(db, owner, mediaId);
      await db.query(
        `INSERT INTO ${cd}.cd_style_presets(owner_id, style_key, media_id, updated_at) VALUES($1, $2, $3, now())
         ON CONFLICT (owner_id, style_key) DO UPDATE SET media_id = excluded.media_id, updated_at = now()`,
        [owner, styleKey, mediaId],
      );
      const { rows: [row] } = await db.query<{ styleKey: string; mediaId: string; media: ComicMedia; updatedAt: Date }>(
        `SELECT p.style_key AS "styleKey", p.media_id AS "mediaId", ${mediaJson} AS media, p.updated_at AS "updatedAt"
         FROM ${cd}.cd_style_presets p JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (p.owner_id, p.media_id)
         WHERE p.owner_id=$1 AND p.style_key=$2`,
        [owner, styleKey],
      );
      return { ...row, updatedAt: row.updatedAt.toISOString() };
    });
  }

  async uploadStylePreset(owner: string, styleKey: string, media: StoredComicMedia): Promise<ComicStylePreset> {
    return libraryTransaction(this.pool, async db => {
      await requireComicChoice(db, owner, "style", styleKey);
      await insertComicMedia(db, media);
      await db.query(
        `INSERT INTO ${cd}.cd_style_presets(owner_id, style_key, media_id, updated_at) VALUES($1, $2, $3, now())
         ON CONFLICT (owner_id, style_key) DO UPDATE SET media_id = excluded.media_id, updated_at = now()`,
        [owner, styleKey, media.id],
      );
      const { rows: [row] } = await db.query<{ styleKey: string; mediaId: string; media: ComicMedia; updatedAt: Date }>(
        `SELECT p.style_key AS "styleKey", p.media_id AS "mediaId", ${mediaJson} AS media, p.updated_at AS "updatedAt"
         FROM ${cd}.cd_style_presets p JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (p.owner_id, p.media_id)
         WHERE p.owner_id=$1 AND p.style_key=$2`,
        [owner, styleKey],
      );
      return { ...row, updatedAt: row.updatedAt.toISOString() };
    });
  }

  async removeStylePreset(owner: string, styleKey: string): Promise<void> {
    await this.pool.query(`DELETE FROM ${cd}.cd_style_presets WHERE owner_id=$1 AND style_key=$2`, [owner, styleKey]);
  }

  async storeStyleReferenceMedia(owner: string, media: StoredComicMedia): Promise<ComicMedia> {
    if (media.owner !== owner) throw new ComicLibraryError("INVALID_INPUT", 400);
    if (media.mime !== "image/jpeg" && media.mime !== "image/png" && media.mime !== "image/webp") {
      throw new ComicLibraryError("UNSUPPORTED_MEDIA", 415);
    }
    return libraryTransaction(this.pool, async db => {
      await insertComicMedia(db, media);
      const { id, mime, sizeBytes, width, height, durationMs, thumbnailKey } = media;
      return { id, mime, sizeBytes, width, height, durationMs, hasThumbnail: !!thumbnailKey };
    });
  }

  async listCustomStyles(owner: string, includeArchived = false, db: ComicQuery = this.pool): Promise<ComicCustomStyle[]> {
    const { rows } = await db.query<CustomStyleRow>(
      `${customStyleSelect} WHERE c.owner_id=$1 AND ($2::boolean OR c.archived_at IS NULL)
       ORDER BY (c.archived_at IS NOT NULL) ASC, c.updated_at DESC, c.id DESC`,
      [owner, includeArchived],
    );
    return rows.map(toCustomStyle);
  }

  async getCustomStyle(owner: string, id: string, db: ComicQuery = this.pool): Promise<ComicCustomStyle | null> {
    const { rows } = await db.query<CustomStyleRow>(
      `${customStyleSelect} WHERE c.owner_id=$1 AND c.id=$2`,
      [owner, id],
    );
    return rows[0] ? toCustomStyle(rows[0]) : null;
  }

  async createCustomStyle(owner: string, input: ComicCustomStyleInput): Promise<ComicCustomStyle> {
    const description = (input.description || input.styleProfile?.customDescription || "").trim();
    assertComicDramaCompliance([
      { field: "customStyle.name", text: input.name },
      { field: "customStyle.description", text: description },
    ]);
    const styleProfile = normalizeCustomStyleProfile({ ...input, description });
    return libraryTransaction(this.pool, async db => {
      if (input.referenceMediaId) await assertImageMediaOwned(db, owner, input.referenceMediaId);
      const { rows: [inserted] } = await db.query<{ id: string }>(
        `INSERT INTO ${cd}.cd_custom_styles(owner_id, name, description, style_profile, reference_media_id)
         VALUES($1, $2, $3, $4, $5) RETURNING id`,
        [owner, input.name, description, styleProfile, input.referenceMediaId ?? null],
      );
      const created = await this.getCustomStyle(owner, inserted.id, db);
      if (!created) libraryMissing();
      return created;
    });
  }

  async updateCustomStyle(owner: string, id: string, input: ComicCustomStyleUpdate): Promise<ComicCustomStyle> {
    const description = (input.description || input.styleProfile?.customDescription || "").trim();
    assertComicDramaCompliance([
      { field: "customStyle.name", text: input.name },
      { field: "customStyle.description", text: description },
    ]);
    const styleProfile = normalizeCustomStyleProfile({ ...input, description });
    return libraryTransaction(this.pool, async db => {
      const existing = await this.getCustomStyle(owner, id, db);
      if (!existing) libraryMissing();
      if (input.referenceMediaId) await assertImageMediaOwned(db, owner, input.referenceMediaId);
      const nextRefId = input.referenceMediaId === undefined ? existing.referenceMediaId : input.referenceMediaId;
      await db.query(
        `UPDATE ${cd}.cd_custom_styles
         SET name=$3, description=$4, style_profile=$5, reference_media_id=$6, updated_at=clock_timestamp()
         WHERE owner_id=$1 AND id=$2`,
        [owner, id, input.name, description, styleProfile, nextRefId],
      );
      const updated = await this.getCustomStyle(owner, id, db);
      if (!updated) libraryMissing();
      return updated;
    });
  }

  async uploadCustomStyleReference(owner: string, id: string, media: StoredComicMedia): Promise<ComicCustomStyle> {
    if (media.mime !== "image/jpeg" && media.mime !== "image/png" && media.mime !== "image/webp") {
      throw new ComicLibraryError("UNSUPPORTED_MEDIA", 415);
    }
    return libraryTransaction(this.pool, async db => {
      const existing = await this.getCustomStyle(owner, id, db);
      if (!existing) libraryMissing();
      await insertComicMedia(db, media);
      await db.query(
        `UPDATE ${cd}.cd_custom_styles SET reference_media_id=$3, updated_at=clock_timestamp() WHERE owner_id=$1 AND id=$2`,
        [owner, id, media.id],
      );
      const updated = await this.getCustomStyle(owner, id, db);
      if (!updated) libraryMissing();
      return updated;
    });
  }

  async removeCustomStyleReference(owner: string, id: string): Promise<ComicCustomStyle> {
    return libraryTransaction(this.pool, async db => {
      const existing = await this.getCustomStyle(owner, id, db);
      if (!existing) libraryMissing();
      await db.query(
        `UPDATE ${cd}.cd_custom_styles SET reference_media_id=NULL, updated_at=clock_timestamp() WHERE owner_id=$1 AND id=$2`,
        [owner, id],
      );
      const updated = await this.getCustomStyle(owner, id, db);
      if (!updated) libraryMissing();
      return updated;
    });
  }

  async archiveCustomStyle(owner: string, id: string, archived: boolean): Promise<void> {
    const res = await this.pool.query(
      `UPDATE ${cd}.cd_custom_styles
       SET archived_at = CASE WHEN $3 THEN coalesce(archived_at, now()) ELSE NULL END, updated_at=clock_timestamp()
       WHERE owner_id=$1 AND id=$2`,
      [owner, id, archived],
    );
    if (!res.rowCount) libraryMissing();
  }

  async deleteCustomStyle(owner: string, id: string): Promise<void> {
    const res = await this.pool.query(
      `DELETE FROM ${cd}.cd_custom_styles WHERE owner_id=$1 AND id=$2`,
      [owner, id],
    );
    if (!res.rowCount) libraryMissing();
  }

  async getAll(owner: string): Promise<ComicUserSettings> {
    const [preferences, stylePresets, customStyles] = await Promise.all([
      this.getPreferences(owner),
      this.listStylePresets(owner),
      this.listCustomStyles(owner, false),
    ]);
    return { preferences, stylePresets, customStyles };
  }
}
