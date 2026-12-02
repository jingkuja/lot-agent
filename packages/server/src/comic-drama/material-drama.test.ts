import { Hono } from "hono";
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComicDictionaryRepository, StoredComicMedia } from "@lot-agent/core/comic-drama";
import { PgComicGeneration } from "./generation-repository.js";
import { createComicGenerationRoutes } from "./generation-routes.js";
import { PgComicLibrary } from "./library-repository.js";
import { createComicLibraryRoutes } from "./library-routes.js";
import type { ComicMediaLibrary } from "./media-library.js";
import type { PgComicDramaRepository } from "./repository.js";

const uuid = (n: number) => `abcdef01-2345-4567-8abc-${String(n).padStart(12, "0")}`;
const owner = uuid(1);
const dramaId = uuid(10);
const foreignDramaId = uuid(11);
const materialId = uuid(20);
const mediaId = uuid(30);

afterEach(() => vi.restoreAllMocks());

describe("comic-drama material drama ownership", () => {
  it("lists, adds, and edits materials with drama_id validation in PgComicLibrary", async () => {
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [], rowCount: 0 };
      if (sql.includes("FROM lot_comic_drama.cd_materials m") && sql.includes("JOIN LATERAL")) {
        return {
          rows: [{
            id: materialId,
            kind: "scene",
            name: "Night Street",
            categoryKey: null,
            tags: [],
            dramaId,
            dramaTitle: "Rainy Store",
            archived: false,
            version: 1,
            media: { id: mediaId, mime: "image/png", sizeBytes: 1024, width: 512, height: 512, durationMs: null, hasThumbnail: true },
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("SELECT 1 FROM lot_comic_drama.cd_dramas")) {
        return { rows: params?.[1] === dramaId ? [{ ok: 1 }] : [], rowCount: params?.[1] === dramaId ? 1 : 0 };
      }
      if (sql.includes("INSERT INTO lot_comic_drama.cd_materials")) {
        return { rows: [{ id: materialId }], rowCount: 1 };
      }
      if (sql.includes("FROM lot_comic_drama.cd_materials m") && sql.includes("FOR UPDATE OF m")) {
        return { rows: [{ kind: "scene", name: "Old", categoryKey: null, tags: [], dramaId: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = {
      query,
      connect: async () => ({ query, release: vi.fn() }),
    } as unknown as Pool;
    const repo = new PgComicLibrary(pool);

    const byDrama = await repo.listMaterials(owner, { archived: "false", page: 1, dramaId });
    expect(byDrama.entries[0]?.dramaId).toBe(dramaId);
    expect(query.mock.calls.at(-1)?.[0]).toContain("AND d.id=$8::uuid");
    expect(query.mock.calls.at(-1)?.[1]).toContain(dramaId);

    await repo.listMaterials(owner, { archived: "false", page: 1, dramaId: "unassigned" });
    expect(query.mock.calls.at(-1)?.[0]).toContain("AND d.id IS NULL");

    const media: StoredComicMedia = {
      id: mediaId,
      owner,
      storageKey: `${mediaId}.png`,
      thumbnailKey: null,
      mime: "image/png",
      sizeBytes: 1024,
      width: 512,
      height: 512,
      durationMs: null,
      hasThumbnail: true,
    };
    const createdId = await repo.addMaterial(owner, {
      kind: "scene",
      name: "Night Street",
      categoryKey: null,
      tags: [],
      dramaId,
    }, media);
    expect(createdId).toBe(materialId);
    const insertCall = query.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO lot_comic_drama.cd_materials"));
    expect(insertCall?.[1]?.at(-1)).toBe(dramaId);

    await expect(repo.addMaterial(owner, {
      kind: "scene",
      name: "Foreign",
      categoryKey: null,
      tags: [],
      dramaId: foreignDramaId,
    }, media)).rejects.toMatchObject({ code: "INVALID_INPUT", status: 400 });

    await repo.editMaterial(owner, materialId, { name: "Updated", categoryKey: null, tags: ["rain"], dramaId });
    const updateCall = query.mock.calls.find(([sql]) => String(sql).includes("UPDATE lot_comic_drama.cd_materials SET"));
    expect(updateCall?.[1]?.[4]).toBe(dramaId);
  });

  it("parses dramaId on POST /materials/upload and passes it to repo.addMaterial", async () => {
    const addMaterial = vi.fn().mockResolvedValue(materialId);
    const app = new Hono<{ Variables: { userId: string } }>();
    app.use("*", async (c, next) => { c.set("userId", owner); await next(); });
    const upload: ComicMediaLibrary["upload"] = async (_req, _owner, _kind, save) => save({
      id: mediaId,
      owner,
      storageKey: `${mediaId}.png`,
      thumbnailKey: null,
      mime: "image/png",
      sizeBytes: 128,
      width: 256,
      height: 256,
      durationMs: null,
      hasThumbnail: true,
    });
    app.route("/", createComicLibraryRoutes(
      { addMaterial } as unknown as PgComicLibrary,
      {} as ComicDictionaryRepository,
      { upload } as unknown as ComicMediaLibrary,
    ));

    const res = await app.request(`/materials/upload?kind=prop&name=Key&dramaId=${dramaId}`, { method: "POST" });
    expect(res.status).toBe(201);
    expect(addMaterial).toHaveBeenCalledWith(owner, expect.objectContaining({ kind: "prop", name: "Key", dramaId }), expect.anything());

    const emptyRes = await app.request("/materials/upload?kind=prop&name=Key&dramaId=", { method: "POST" });
    expect(emptyRes.status).toBe(201);
    expect(addMaterial).toHaveBeenLastCalledWith(owner, expect.objectContaining({ dramaId: null }), expect.anything());
  });

  it("validates dramaId in /materials/generation-preview and stores it via quote", async () => {
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM lot_comic_drama.cd_dramas")) {
        return { rows: params?.[1] === dramaId ? [{ ok: 1 }] : [], rowCount: params?.[1] === dramaId ? 1 : 0 };
      }
      return { rows: [] };
    });
    const pool = { query, connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
    const quote = vi.spyOn(PgComicGeneration.prototype, "quote").mockResolvedValue({
      confirmationId: null, expiresAt: null, items: [], skipped: [], currency: "CNY", totalMicros: null,
    });

    const app = new Hono<{ Variables: { userId: string } }>();
    app.use("*", async (c, next) => { c.set("userId", owner); await next(); });
    app.route("/", createComicGenerationRoutes({
      pool,
      library: {} as PgComicLibrary,
      series: {} as PgComicDramaRepository,
      media: { assertAvailable: vi.fn() } as unknown as ComicMediaLibrary,
      quotePrice: async () => null,
      queue: { publishNewTask: vi.fn(), canResumePersisted: vi.fn(), resumePersisted: vi.fn() },
    }));

    const okRes = await app.request("/materials/generation-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "scene", name: "Alley", prompt: "Rainy alley", dramaId }),
    });
    expect(okRes.status).toBe(200);
    expect(quote.mock.calls[0]?.[9]).toEqual({ name: "Alley", kind: "scene", dramaId });

    const badRes = await app.request("/materials/generation-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "scene", name: "Alley", prompt: "Rainy alley", dramaId: foreignDramaId }),
    });
    expect(badRes.status).toBe(400);
  });
});
