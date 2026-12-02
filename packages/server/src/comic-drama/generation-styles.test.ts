import { Hono } from "hono";
import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { ComicCharacterDetail, ComicDramaDetail } from "@lot-agent/core/comic-drama";
import { readComicDictionary } from "./dictionary.js";
import { PgComicGeneration } from "./generation-repository.js";
import { createComicGenerationRoutes } from "./generation-routes.js";
import type { ComicQuery } from "./library-db.js";
import type { PgComicLibrary } from "./library-repository.js";
import type { ComicMediaLibrary } from "./media-library.js";
import type { PgComicDramaRepository } from "./repository.js";
import type { PgComicVideo } from "./video-repository.js";

const owner = "abcdef01-2345-4567-8abc-000000000001";
const characterId = "abcdef01-2345-4567-8abc-000000000002";
const outfitId = "abcdef01-2345-4567-8abc-000000000003";
const mediaId = "abcdef01-2345-4567-8abc-000000000004";
const media = { id: mediaId, mime: "image/png", width: 1024, height: 1024, sizeBytes: 4096, durationMs: null, hasThumbnail: true };

afterEach(() => vi.restoreAllMocks());

it("keeps existing custom styles on matching keys and honors user order ahead of the default", async () => {
  const labels = { zh: "剪纸", en: "Paper cutout", id: "Potongan kertas" };
  const custom = { key: "pixel_art", labels, inactive: false, sort: 1 };
  const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [custom] });
  const db = { query } as ComicQuery;
  const defaults = await readComicDictionary(db, owner, "style", "thick_painting");
  expect(defaults[0].key).toBe("thick_painting");
  const ordered = await readComicDictionary(db, owner, "style", "thick_painting");
  expect(ordered[0]).toMatchObject({ key: "pixel_art", labels, system: false });
  expect(ordered[1].key).toBe("thick_painting");
});

it("places character_sheet first in slot dictionary even when older slots have saved sort order", async () => {
  const query = vi.fn().mockResolvedValueOnce({
    rows: [
      { key: "front", labels: null, inactive: false, sort: 1 },
      { key: "side", labels: null, inactive: false, sort: 2 },
    ],
  }).mockResolvedValueOnce({
    rows: [
      { key: "front", labels: null, inactive: false, sort: 1 },
      { key: "character_sheet", labels: null, inactive: false, sort: 2 },
    ],
  });
  const db = { query } as ComicQuery;
  const legacyOrdered = await readComicDictionary(db, owner, "slot");
  expect(legacyOrdered[0].key).toBe("character_sheet");
  const explicitlyOrdered = await readComicDictionary(db, owner, "slot");
  expect(explicitlyOrdered.slice(0, 2).map(entry => entry.key)).toEqual(["front", "character_sheet"]);
});

it("freezes the selected rendering style in character and material image previews", async () => {
  const query = vi.fn(async (sql: string, parameters?: string[]) => {
    if (sql.includes("cd_style_presets") && parameters?.[1] === "3d_cartoon") {
      return { rows: [{ styleKey: "3d_cartoon", mediaId, media, updatedAt: new Date(0) }] };
    }
    if (sql.includes("cd_characters")) return { rows: [{ stamp: "character-revision" }] };
    if (sql.includes("cd_materials")) return { rows: [{ stamp: "material-revision" }] };
    return { rows: [] };
  });
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const character: ComicCharacterDetail = {
    id: characterId, name: "Lin", age: "", personality: "", appearance: "Short hair", aliases: [], tags: [],
    gender: null, roleKey: "lead", archived: false, cover: null, assets: [], outfits: [{ id: outfitId, name: "Raincoat" }],
  };
  const quote = vi.spyOn(PgComicGeneration.prototype, "quote").mockResolvedValue({
    confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
  });
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => { c.set("userId", owner); await next(); });
  app.route("/", createComicGenerationRoutes({
    pool,
    library: {
      validateCharacterAsset: vi.fn(),
      getCharacter: vi.fn().mockResolvedValue(character),
      materialInput: vi.fn().mockResolvedValue({ kind: "prop", name: "Key", tags: [] }),
    } as unknown as PgComicLibrary,
    series: {} as PgComicDramaRepository,
    media: { assertAvailable: vi.fn() } as unknown as ComicMediaLibrary,
    quotePrice: async () => null,
    queue: { publishNewTask: vi.fn(), canResumePersisted: vi.fn(), resumePersisted: vi.fn() },
  }));
  const preview = (path: string, body: object) => app.request(`${path}/generation-preview`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

  expect((await preview(`/characters/${characterId}`, { kind: "slot", key: "front", outfitId, styleKey: "3d_cartoon" })).status).toBe(200);
  const [characterInput] = quote.mock.calls[0][4];
  expect(characterInput.prompt).toContain("rounded silhouettes");
  expect(characterInput.prompt).toContain("Use the first reference image for rendering, palette, and lighting only.");
  expect(characterInput.prompt).not.toContain("squash and stretch");
  expect(characterInput.references).toMatchObject([{ mediaId }]);

  expect((await preview("/materials", { kind: "scene", name: "Cafe", prompt: "Rain at dusk", styleKey: "live_action" })).status).toBe(200);
  const [sceneInput] = quote.mock.calls[1][4];
  expect(sceneInput.prompt).toContain("photorealistic live-action cinematography");
  expect(sceneInput.prompt).toContain("Rain at dusk");
  expect(sceneInput.prompt).not.toContain("natural actor performances");

  expect((await preview(`/materials/${mediaId}`, { kind: "prop", materialId: mediaId, prompt: "Brass key", styleKey: "pixel_art" })).status)
    .toBe(200);
  expect(quote.mock.calls[2][4][0].prompt).toContain("low-resolution pixel grid");
});

it("resolves composed style profiles, enforces ownership on custom refs, and detects stale series style refs on confirm", async () => {
  const seriesId = "abcdef01-2345-4567-8abc-000000000010";
  const clipId = "abcdef01-2345-4567-8abc-000000000011";
  const dramaStyleMediaId = "abcdef01-2345-4567-8abc-000000000012";
  const customStyleId = "abcdef01-2345-4567-8abc-000000000013";
  const foreignMediaId = "abcdef01-2345-4567-8abc-000000000099";

  const detail: ComicDramaDetail = {
    series: {
      id: seriesId,
      dramaId: "abcdef01-2345-4567-8abc-000000000014",
      parentId: null,
      title: "Ep 1",
      logline: "",
      seriesGroup: null,
      episodeNo: 1,
      styleKey: "semi_realistic",
      styleProfile: {
        mode: "composed",
        presetKey: "semi_realistic",
        baseStyle: "semi_realistic",
        artStyle: "korean",
        renderingTechnique: "impasto",
        genre: "urban",
        colorMood: "bright",
      },
      styleReferenceMediaId: dramaStyleMediaId,
      aspectRatio: "9:16",
      videoModel: null,
      revision: 1,
      archivedAt: null,
    },
    clips: [{
      id: clipId,
      revision: 1,
      selectionRevision: 1,
      ordinal: 1,
      draft: {
        schemaVersion: 1,
        durationMs: 5000,
        scene: "Lobby",
        shots: [{ id: "abcdef01-2345-4567-8abc-000000000015", framingKey: "medium", movementKey: "fixed", description: "Rain", durationShare: 100 }],
        lines: [],
      },
    }],
    script: null,
    cast: [],
  };

  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FROM lot_comic_drama.cd_media WHERE owner_id=$1 AND id=$2")) {
      if (params?.[1] === dramaStyleMediaId) {
        return { rows: [{ ...media, id: dramaStyleMediaId }] };
      }
      return { rows: [] };
    }
    if (sql.includes("FROM lot_comic_drama.cd_custom_styles")) {
      return { rows: [] };
    }
    if (sql.includes("cd_characters")) return { rows: [{ stamp: "character-revision" }] };
    if (sql.includes("cd_materials")) return { rows: [{ stamp: "material-revision" }] };
    return { rows: [] };
  });
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const quote = vi.spyOn(PgComicGeneration.prototype, "quote").mockResolvedValue({
    confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
  });

  const character: ComicCharacterDetail = {
    id: characterId, name: "Lin", age: "", personality: "", appearance: "Short hair", aliases: [], tags: [],
    gender: null, roleKey: "lead", archived: false, cover: null, assets: [], outfits: [{ id: outfitId, name: "Suit" }],
  };
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => { c.set("userId", owner); await next(); });
  app.route("/", createComicGenerationRoutes({
    pool,
    library: {
      validateCharacterAsset: vi.fn(),
      getCharacter: vi.fn().mockResolvedValue(character),
      materialInput: vi.fn().mockResolvedValue({ kind: "prop", name: "Key", tags: [] }),
    } as unknown as PgComicLibrary,
    series: { get: vi.fn().mockResolvedValue(detail) } as unknown as PgComicDramaRepository,
    media: { assertAvailable: vi.fn(), inspectVideoReference: vi.fn() } as unknown as ComicMediaLibrary,
    quotePrice: async () => ({ modelId: "gpt-image-2.5-flare", amountMicros: 1000 }),
    queue: { publishNewTask: vi.fn(), canResumePersisted: vi.fn(), resumePersisted: vi.fn() },
  }));

  // 1. Series keyframe preview uses composed dimensions and series-level unified reference image
  const seriesRes = await app.request(`/series/${seriesId}/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedSeriesRevision: 1, mode: "keyframe", targets: [{ clipId, expectedRevision: 1 }] }),
  });
  expect(seriesRes.status).toBe(200);
  const frozenInput = quote.mock.calls[0]![4][0]!;
  expect(frozenInput.prompt).toContain("Korean manhwa aesthetic");
  expect(frozenInput.prompt).toContain("metropolitan architecture");
  expect(frozenInput.references).toMatchObject([{ mediaId: dramaStyleMediaId, kind: "style" }]);
  expect(quote.mock.calls[0]![7]).toMatchObject([{
    mediaId: dramaStyleMediaId, styleSource: "series", styleSourceId: seriesId,
  }]);

  // 2. Character preview rejects unowned customStyleId and unowned styleReferenceMediaId
  const badCustom = await app.request(`/characters/${characterId}/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "slot", key: "front", outfitId, customStyleId }),
  });
  expect(badCustom.status).toBe(400);

  const badRef = await app.request(`/characters/${characterId}/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "slot", key: "front", outfitId, styleKey: "custom", styleReferenceMediaId: foreignMediaId }),
  });
  expect(badRef.status).toBe(400);

  // 3. Compliance rejection on customDescription
  const unsafeRes = await app.request(`/materials`, { method: "GET" });
  expect(unsafeRes.status).toBe(404);
  const unsafeMat = await app.request(`/materials/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "scene",
      name: "Room",
      prompt: "Dark room",
      styleKey: "custom",
      styleProfile: { mode: "custom", customDescription: "包含血腥虐杀画面" },
    }),
  });
  expect(unsafeMat.status).toBe(400);

  // 4. Stale series style reference detected during quote confirm
  const confirmPool = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("FROM lot_comic_drama.cd_series") && sql.includes("style_reference_media_id")) {
        return { rows: [{ mediaId: null }] };
      }
      return { rows: [] };
    }),
  } as unknown as Pool;
  const genRepo = new PgComicGeneration(confirmPool);
  const verify = (genRepo as unknown as {
    verifyVisualReferences: (db: ComicQuery, u: string, f: unknown, i: unknown) => Promise<void>;
  }).verifyVisualReferences.bind(genRepo);
  await expect(verify(confirmPool, owner, [{
    materialId: null, mediaId: dramaStyleMediaId, version: 1, styleSource: "series", styleSourceId: seriesId,
  }], [])).rejects.toMatchObject({ code: "QUOTE_STALE", status: 409 });
  void ({} as PgComicVideo);
});

it("builds a single-image 16:9 four-view prompt for character_sheet and reuses it as fallback reference", async () => {
  const sheetMedia = { ...media, id: "abcdef01-2345-4567-8abc-000000000021", width: 1536, height: 864 };
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("cd_characters")) return { rows: [{ stamp: "character-revision" }] };
    return { rows: [] };
  });
  const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const character: ComicCharacterDetail = {
    id: characterId,
    name: "Lin",
    age: "24",
    personality: "Calm",
    appearance: "Long dark wavy hair, fair skin",
    aliases: [],
    tags: [],
    gender: "female",
    roleKey: "lead",
    archived: false,
    cover: null,
    assets: [{ kind: "slot", key: "character_sheet", outfitId, version: 1, media: sheetMedia }],
    outfits: [{ id: outfitId, name: "Blush pink silk pajamas" }],
  };
  const quote = vi.spyOn(PgComicGeneration.prototype, "quote").mockResolvedValue({
    confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
  });
  const quotePrice = vi.fn(async () => ({ modelId: "gpt-image-2.5-flare", amountMicros: 1000 }));
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => { c.set("userId", owner); await next(); });
  app.route("/", createComicGenerationRoutes({
    pool,
    library: {
      validateCharacterAsset: vi.fn(),
      getCharacter: vi.fn().mockResolvedValue(character),
    } as unknown as PgComicLibrary,
    series: {} as PgComicDramaRepository,
    media: { assertAvailable: vi.fn() } as unknown as ComicMediaLibrary,
    quotePrice,
    queue: { publishNewTask: vi.fn(), canResumePersisted: vi.fn(), resumePersisted: vi.fn() },
  }));

  const res = await app.request(`/characters/${characterId}/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "slot", key: "character_sheet", outfitId, styleKey: "live_action" }),
  });
  expect(res.status).toBe(200);
  expect(quotePrice).toHaveBeenCalledWith(owner, undefined, expect.objectContaining({ size: "1536x864" }));
  const [sheetInput] = quote.mock.calls[0]![4];
  expect(sheetInput).toMatchObject({ aspectRatio: "16:9", target: { kind: "slot", key: "character_sheet", outfitId }, references: [] });
  expect(sheetInput.prompt).toContain("ONE single horizontal 16:9 character reference sheet");
  expect(sheetInput.prompt).toContain("close-up headshot portrait");
  expect(sheetInput.prompt).toContain("front view, side profile view, and back view");
  expect(sheetInput.prompt).toContain("seamless pure white studio background (#FFFFFF)");
  expect(sheetInput.prompt).toContain("Gender: female.");
  expect(sheetInput.prompt).toContain("Outfit: Blush pink silk pajamas.");

  const exprRes = await app.request(`/characters/${characterId}/generation-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "expression", key: "smile" }),
  });
  expect(exprRes.status).toBe(200);
  expect(quotePrice).toHaveBeenLastCalledWith(owner, undefined, expect.objectContaining({ size: "1024x1024" }));
  const [exprInput] = quote.mock.calls[1]![4];
  expect(exprInput).toMatchObject({ aspectRatio: "1:1", references: [{ mediaId: sheetMedia.id }] });
});
