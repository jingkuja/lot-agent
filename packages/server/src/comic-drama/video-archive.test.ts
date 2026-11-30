import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Pool, PoolClient } from "pg";
import { ComicLibraryError } from "./library-db.js";
import type { PgComicLibrary } from "./library-repository.js";
import type { ComicMediaLibrary } from "./media-library.js";
import type { GenerationQueue } from "./generation-routes.js";
import { PgComicVideo } from "./video-repository.js";
import { createComicVideoRoutes } from "./video-routes.js";

const uuid = (n: number) => `abcdef01-2345-4567-8abc-${String(n).padStart(12, "0")}`;
const ownerId = uuid(1);
const takeId = uuid(10);
const targetId = uuid(20);
const mediaId = uuid(30);

function makeApp(repo: PgComicVideo, media: Partial<ComicMediaLibrary> = {}) {
  const app = new Hono<{ Variables: { userId: string } }>();
  app.use("*", async (c, next) => {
    c.set("userId", ownerId);
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof ComicLibraryError) return c.json({ code: error.code }, error.status);
    return c.json({ code: "INTERNAL" }, 500);
  });
  app.route("/", createComicVideoRoutes({
    repo,
    media: media as ComicMediaLibrary,
    queue: {} as GenerationQueue,
    library: {} as PgComicLibrary,
  }));
  return app;
}

describe("comic video archive, restore, and permanent deletion", () => {
  it("routes GET /videos?archived=true, archive, restore, and DELETE /video-takes/:id", async () => {
    const sampleTake = {
      id: takeId,
      targetId,
      requestId: uuid(11),
      mediaId,
      posterMediaId: null,
      characterTarget: null,
      mode: "from_keyframe",
      progress: 100,
      cancelRequested: false,
      canRecover: false,
      creditCheck: null,
      clipRevision: 1,
      createdAt: "2026-11-30T10:00:00.000Z",
      archivedAt: "2026-11-30T12:00:00.000Z",
      state: "ready" as const,
      error: null,
      version: 2,
      adopted: false,
      modelId: "doubao-seedance-2-5",
      durationMs: 8000,
      completedAt: "2026-11-30T10:02:00.000Z",
      seriesId: uuid(2),
      seriesTitle: "第 1 集",
      ordinal: 1,
      scene: "便利店",
      clipSelectionRevision: 1,
    };
    const removeRenderFile = vi.fn(async () => {});
    const repo = {
      history: vi.fn(async () => ({ entries: [sampleTake], nextCursor: null })),
      archive: vi.fn(async () => sampleTake),
      restore: vi.fn(async () => ({ ...sampleTake, archivedAt: null })),
      removeArchived: vi.fn(async () => ({ id: takeId, key: `${mediaId}.mp4` })),
      purgeDeletedFile: vi.fn(async (file: { id: string; key: string }, fn: (k: string) => Promise<void>) => fn(file.key)),
    } as unknown as PgComicVideo;

    const app = makeApp(repo, { removeRenderFile });
    const listRes = await app.request("/videos?archived=true");
    expect(listRes.status).toBe(200);
    expect(repo.history).toHaveBeenCalledWith(ownerId, { archived: "true" });

    const archiveRes = await app.request(`/video-takes/${takeId}/archive`, { method: "POST" });
    expect(archiveRes.status).toBe(200);
    expect(repo.archive).toHaveBeenCalledWith(ownerId, takeId);

    const restoreRes = await app.request(`/video-takes/${takeId}/restore`, { method: "POST" });
    expect(restoreRes.status).toBe(200);
    expect(repo.restore).toHaveBeenCalledWith(ownerId, takeId);

    const deleteRes = await app.request(`/video-takes/${takeId}`, { method: "DELETE" });
    expect(deleteRes.status).toBe(200);
    expect(repo.removeArchived).toHaveBeenCalledWith(ownerId, takeId);
    expect(removeRenderFile).toHaveBeenCalledWith(`${mediaId}.mp4`);
  });

  it("enforces running guard, archive-first guard, active edit/render guard, and adopted clearing in PgComicVideo", async () => {
    const queries: string[] = [];
    const makeTxPool = (handler: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number }): Pool => {
      const client = {
        query: async (sql: string, params?: unknown[]) => {
          queries.push(sql);
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("SAVEPOINT")
            || sql.startsWith("ROLLBACK TO")) {
            return { rows: [], rowCount: 0 };
          }
          return handler(sql, params);
        },
        release: () => {},
      } as unknown as PoolClient;
      return {
        connect: async () => client,
        query: async (sql: string, params?: unknown[]) => handler(sql, params),
      } as unknown as Pool;
    };

    // Running take -> TAKE_NOT_ARCHIVABLE (409)
    const runningRepo = new PgComicVideo(makeTxPool(() => ({
      rows: [{ status: "running", targetId, archivedAt: null }], rowCount: 1,
    })));
    await expect(runningRepo.archive(ownerId, takeId)).rejects.toMatchObject({ code: "TAKE_NOT_ARCHIVABLE", status: 409 });

    // Ready adopted take -> archives and clears adopted_video_take_id
    queries.length = 0;
    const readyRepo = new PgComicVideo(makeTxPool(sql => {
      if (sql.includes("FROM lot_comic_drama.cd_takes") && sql.includes("FOR UPDATE")) {
        return { rows: [{ status: "ready", targetId, archivedAt: null }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM lot_comic_drama.cd_clips")) {
        return { rows: [{ id: targetId }], rowCount: 1 };
      }
      return { rows: [{ id: takeId, archivedAt: "2026-11-30T12:00:00Z" }], rowCount: 1 };
    }));
    await readyRepo.archive(ownerId, takeId);
    expect(queries.some(sql => sql.includes("UPDATE lot_comic_drama.cd_takes SET archived_at=now()"))).toBe(true);
    expect(queries.some(sql => sql.includes("UPDATE lot_comic_drama.cd_clips SET adopted_video_take_id=NULL"))).toBe(true);

    // Unarchived take delete -> TAKE_NOT_ARCHIVED (409)
    const unarchivedRepo = new PgComicVideo(makeTxPool(() => ({
      rows: [{ mediaId, archivedAt: null, deletedAt: null, deletedStorageKey: null }], rowCount: 1,
    })));
    await expect(unarchivedRepo.removeArchived(ownerId, takeId)).rejects.toMatchObject({ code: "TAKE_NOT_ARCHIVED", status: 409 });

    // In-use edit take delete -> TAKE_IN_USE (409)
    const editBusyRepo = new PgComicVideo(makeTxPool(sql => {
      if (sql.includes("FROM lot_comic_drama.cd_takes")) {
        return { rows: [{ mediaId, archivedAt: new Date(), deletedAt: null, deletedStorageKey: null }], rowCount: 1 };
      }
      if (sql.includes("FROM lot_comic_drama.cd_edit_takes")) return { rows: [{}], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }));
    await expect(editBusyRepo.removeArchived(ownerId, takeId)).rejects.toMatchObject({ code: "TAKE_IN_USE", status: 409 });

    // Clean archived take delete -> clears media_id, sets deleted_at, deletes cd_media, returns storage key
    queries.length = 0;
    const cleanDeleteRepo = new PgComicVideo(makeTxPool(sql => {
      if (sql.includes("FROM lot_comic_drama.cd_takes WHERE")) {
        return { rows: [{ mediaId, archivedAt: new Date(), deletedAt: null, deletedStorageKey: null }], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM lot_comic_drama.cd_media")) {
        return { rows: [{ key: `${mediaId}.mp4` }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }));
    const removed = await cleanDeleteRepo.removeArchived(ownerId, takeId);
    expect(removed).toEqual({ id: takeId, key: `${mediaId}.mp4` });
    expect(queries.some(sql => sql.includes("SET media_id=NULL, deleted_at=now()"))).toBe(true);
  });
});
