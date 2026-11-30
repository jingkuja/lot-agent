import { Hono } from "hono";
import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { ComicCharacterDetail } from "@lot-agent/core/comic-drama";
import { readComicDictionary } from "./dictionary.js";
import { PgComicGeneration } from "./generation-repository.js";
import { createComicGenerationRoutes } from "./generation-routes.js";
import type { ComicQuery } from "./library-db.js";
import type { PgComicLibrary } from "./library-repository.js";
import type { ComicMediaLibrary } from "./media-library.js";
import type { PgComicDramaRepository } from "./repository.js";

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
