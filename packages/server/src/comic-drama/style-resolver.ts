import {
  defaultComicStyleProfile, type ComicCustomStyle, type ComicDictionaryEntry, type ComicMedia, type ComicStylePreset,
  type ComicStyleProfile,
} from "@lot-agent/core/comic-drama";
import { assertComicDramaCompliance } from "./compliance.js";
import { readComicDictionary, requireComicChoice } from "./dictionary.js";
import { ComicLibraryError, type ComicQuery } from "./library-db.js";

const cd = "lot_comic_drama";
const mediaJson = `jsonb_build_object('id',m.id,'mime',m.mime,'sizeBytes',m.size_bytes,'width',m.width,'height',m.height,
  'durationMs',m.duration_ms,'hasThumbnail',m.thumbnail_key IS NOT NULL)`;

function isUsableImageMedia(media: Pick<ComicMedia, "mime" | "width" | "height"> | null | undefined): media is ComicMedia {
  return !!media
    && (media.mime === "image/jpeg" || media.mime === "image/png" || media.mime === "image/webp")
    && !!media.width
    && !!media.height;
}

export async function validateStyleInputs(
  db: ComicQuery,
  owner: string,
  input: {
    styleKey: string;
    styleProfile?: ComicStyleProfile | null;
    styleReferenceMediaId?: string | null;
  },
) {
  if (input.styleProfile?.customDescription) {
    assertComicDramaCompliance([{ field: "styleProfile.customDescription", text: input.styleProfile.customDescription }]);
  }
  if (input.styleKey === "custom") {
    const profile = input.styleProfile;
    const hasContent = !!profile?.customDescription?.trim() || !!profile?.customStyleId || !!input.styleReferenceMediaId;
    if (!profile || profile.mode !== "custom" || !hasContent) {
      throw new ComicLibraryError("INVALID_INPUT", 400);
    }
  } else {
    await requireComicChoice(db, owner, "style", input.styleKey);
  }
  if (input.styleProfile?.customStyleId) {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM ${cd}.cd_custom_styles WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL`,
      [owner, input.styleProfile.customStyleId],
    );
    if (!rows[0]) throw new ComicLibraryError("INVALID_REFERENCE", 400);
  }
  if (input.styleReferenceMediaId) {
    const { rows } = await db.query<{ mime: string; width: number | null; height: number | null }>(
      `SELECT mime, width, height FROM ${cd}.cd_media WHERE owner_id=$1 AND id=$2`,
      [owner, input.styleReferenceMediaId],
    );
    if (!rows[0] || !isUsableImageMedia(rows[0])) {
      throw new ComicLibraryError("INVALID_REFERENCE", 400);
    }
  }
}

export type ResolvedStyleReference = {
  media: ComicMedia;
  label: string;
  source: "series" | "drama" | "custom_style" | "preset" | "media";
  sourceId?: string;
  styleKey?: string;
};

export type ResolvedComicStyle = {
  styleKey: string;
  effectiveProfile: ComicStyleProfile | null;
  customStyleLabel?: string;
  customStyleDescription?: string;
  customStyleName?: string;
  reference: ResolvedStyleReference | null;
};

export async function resolveEffectiveComicStyle(
  db: ComicQuery,
  owner: string,
  opts: {
    styleKey?: string | null;
    styleProfile?: ComicStyleProfile | null;
    styleReferenceMediaId?: string | null;
    customStyleId?: string | null;
    seriesId?: string | null;
    dramaId?: string | null;
    skipPresetFallback?: boolean;
    strictOwnership?: boolean;
    dictionary?: readonly ComicDictionaryEntry[];
    readStylePreset?: (styleKey: string) => Promise<ComicStylePreset | null>;
  },
): Promise<ResolvedComicStyle> {
  const customStyleId = opts.customStyleId ?? opts.styleProfile?.customStyleId ?? null;
  const styleKey = opts.styleKey ?? (customStyleId ? "custom" : "");
  const needDict = !!styleKey && styleKey !== "custom" && !opts.dictionary;
  const [dict, customStyle, explicitMedia, preset] = await Promise.all([
    needDict ? readComicDictionary(db, owner, "style") : Promise.resolve(opts.dictionary ?? []),
    customStyleId
      ? db.query<Pick<ComicCustomStyle, "id" | "name" | "description" | "styleProfile" | "referenceMediaId" | "referenceMedia">>(
        `SELECT c.id, c.name, c.description, c.style_profile AS "styleProfile",
           c.reference_media_id AS "referenceMediaId",
           CASE WHEN m.id IS NOT NULL THEN ${mediaJson} ELSE NULL END AS "referenceMedia"
         FROM ${cd}.cd_custom_styles c
         LEFT JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (c.owner_id, c.reference_media_id)
         WHERE c.owner_id=$1 AND c.id=$2${opts.strictOwnership ? " AND c.archived_at IS NULL" : ""}`,
        [owner, customStyleId],
      ).then(r => r.rows[0] ?? null)
      : Promise.resolve(null),
    opts.styleReferenceMediaId
      ? db.query<ComicMedia>(
        `SELECT id, mime, size_bytes AS "sizeBytes", width, height, duration_ms AS "durationMs",
           (thumbnail_key IS NOT NULL) AS "hasThumbnail"
         FROM ${cd}.cd_media WHERE owner_id=$1 AND id=$2`,
        [owner, opts.styleReferenceMediaId],
      ).then(r => r.rows[0] ?? null)
      : Promise.resolve(null),
    !opts.skipPresetFallback && !opts.styleReferenceMediaId && styleKey && styleKey !== "custom"
      ? (opts.readStylePreset
        ? opts.readStylePreset(styleKey)
        : db.query<{ styleKey: string; mediaId: string; media: ComicMedia; updatedAt: Date }>(
          `SELECT p.style_key AS "styleKey", p.media_id AS "mediaId", ${mediaJson} AS media, p.updated_at AS "updatedAt"
           FROM ${cd}.cd_style_presets p
           JOIN ${cd}.cd_media m ON (m.owner_id, m.id) = (p.owner_id, p.media_id)
           WHERE p.owner_id=$1 AND p.style_key=$2`,
          [owner, styleKey],
        ).then(r => (r.rows[0] ? { ...r.rows[0], updatedAt: r.rows[0].updatedAt.toISOString() } : null)))
      : Promise.resolve(null),
  ]);

  if (opts.strictOwnership) {
    if (customStyleId && !customStyle) throw new ComicLibraryError("INVALID_REFERENCE", 400);
    if (opts.styleReferenceMediaId && !isUsableImageMedia(explicitMedia)) {
      throw new ComicLibraryError("INVALID_REFERENCE", 400);
    }
  }

  const dictEntry = styleKey && styleKey !== "custom" ? dict.find(entry => entry.key === styleKey) : undefined;
  const customStyleLabel = dictEntry && dictEntry.system === false ? dictEntry.labels.en : undefined;

  let effectiveProfile: ComicStyleProfile | null = opts.styleProfile ?? null;
  if (!effectiveProfile && customStyle) {
    effectiveProfile = {
      ...customStyle.styleProfile,
      mode: "custom",
      customStyleId: customStyle.id,
      ...(customStyle.description.trim() ? { customDescription: customStyle.description.trim() } : {}),
    };
  } else if (effectiveProfile?.mode === "custom" && customStyle) {
    const desc = effectiveProfile.customDescription?.trim() || customStyle.description.trim();
    effectiveProfile = {
      ...customStyle.styleProfile,
      ...effectiveProfile,
      mode: "custom",
      customStyleId: customStyle.id,
      ...(desc ? { customDescription: desc } : {}),
    };
  } else if (!effectiveProfile && styleKey) {
    effectiveProfile = defaultComicStyleProfile(styleKey);
  }

  const customStyleDescription = effectiveProfile?.customDescription?.trim()
    || customStyle?.description.trim()
    || undefined;
  if (customStyleDescription) {
    assertComicDramaCompliance([{ field: "style.customDescription", text: customStyleDescription }]);
  }

  const labelForRef = customStyle?.name || dictEntry?.labels.en || styleKey || "custom";
  let reference: ResolvedStyleReference | null = null;
  if (isUsableImageMedia(explicitMedia)) {
    reference = {
      media: explicitMedia,
      label: labelForRef,
      source: opts.seriesId ? "series" : opts.dramaId ? "drama" : "media",
      ...(opts.seriesId ? { sourceId: opts.seriesId } : opts.dramaId ? { sourceId: opts.dramaId } : {}),
    };
  } else if (customStyle && isUsableImageMedia(customStyle.referenceMedia)) {
    reference = {
      media: customStyle.referenceMedia,
      label: customStyle.name || labelForRef,
      source: "custom_style",
      sourceId: customStyle.id,
    };
  } else if (preset && isUsableImageMedia(preset.media)) {
    reference = {
      media: preset.media,
      label: dictEntry?.labels.en ?? styleKey,
      source: "preset",
      styleKey: preset.styleKey,
    };
  }

  return {
    styleKey: styleKey || "custom",
    effectiveProfile,
    customStyleLabel,
    customStyleDescription,
    customStyleName: customStyle?.name,
    reference,
  };
}
