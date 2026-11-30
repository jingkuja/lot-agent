import { describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import { ProviderError, type VideoGenerationProvider } from "@lot-agent/core";
import { PgComicVideo, type ComicVideoWork } from "./video-repository.js";
import { runComicVideoGeneration } from "./video-worker.js";

const uuid = (n: number) => `abcdef01-2345-4567-8abc-${String(n).padStart(12, "0")}`;

function makeLockPool(): Pool {
  return {
    async connect(): Promise<PoolClient> {
      return {
        query: async () => ({ rows: [{ locked: true }], rowCount: 1 }),
        release: () => {},
      } as unknown as PoolClient;
    },
  } as unknown as Pool;
}

const workItem: ComicVideoWork = {
  id: uuid(10),
  input: {
    schemaVersion: 1,
    promptVersion: 1,
    seriesId: uuid(1),
    seriesRevision: 1,
    clipId: uuid(2),
    clipRevision: 1,
    mode: "references",
    modelId: "doubao-seedance-2-5",
    aspectRatio: "9:16",
    durationMs: 8000,
    resolution: "720p",
    styleKey: "webtoon",
    prompt: "A rain-soaked street",
    firstFrame: null,
    references: [],
  },
};

function setupRepoSpies() {
  vi.spyOn(PgComicVideo.prototype, "work").mockResolvedValue([workItem]);
  vi.spyOn(PgComicVideo.prototype, "start").mockResolvedValue({
    state: "accepted",
    vendorId: "vendor-1",
    gatewayRequestId: "gw-1",
    httpStatus: 200,
    outputUrl: null,
    creditOverride: false,
  });
  vi.spyOn(PgComicVideo.prototype, "stopped").mockResolvedValue(false);
  vi.spyOn(PgComicVideo.prototype, "progress").mockResolvedValue();
  vi.spyOn(PgComicVideo.prototype, "output").mockResolvedValue();
  vi.spyOn(PgComicVideo.prototype, "save").mockResolvedValue();
  vi.spyOn(PgComicVideo.prototype, "mark").mockResolvedValue();
  vi.spyOn(PgComicVideo.prototype, "touchTask").mockResolvedValue();
  vi.spyOn(PgComicVideo.prototype, "receipt").mockResolvedValue({
    state: "accepted",
    vendorId: "vendor-1",
    gatewayRequestId: "gw-1",
    httpStatus: 200,
  });
}

describe("comic video worker long-running execution", () => {
  it("keeps polling long-running tasks without timeout and pulses heartbeat and touchTask", async () => {
    vi.restoreAllMocks();
    setupRepoSpies();
    const heartbeat = vi.fn();
    let polls = 0;
    const provider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn(async () => {
        polls += 1;
        if (polls < 10) return { taskId: "vendor-1", status: "processing", progress: polls * 9 };
        return { taskId: "vendor-1", status: "completed", url: "https://cdn.example.com/out.mp4", progress: 100 };
      }),
    };
    const download = vi.fn(async (_url, _opts, onBody) => {
      await onBody({ body: new ReadableStream() } as never);
    });
    const result = await runComicVideoGeneration({
      pool: makeLockPool(),
      media: {
        assertAvailable: () => {},
        upload: vi.fn(async (_req, _owner, _kind, save) => {
          await save({ id: uuid(99) } as never);
        }),
      } as never,
      provider: async () => provider,
      checkCredits: vi.fn(async () => null),
      download: download as never,
      heartbeat,
      pollIntervalMs: 1,
      cancelIntervalMs: 50,
      taskHeartbeatIntervalMs: 1,
    }, { id: uuid(50), userId: uuid(100) }, new AbortController().signal);

    expect(result).toEqual({ takeCount: 1 });
    expect(polls).toBe(10);
    expect(heartbeat).toHaveBeenCalled();
    expect(PgComicVideo.prototype.touchTask).toHaveBeenCalledWith(uuid(50));
    expect(PgComicVideo.prototype.output).toHaveBeenCalledWith(uuid(100), workItem.id, "https://cdn.example.com/out.mp4");
    expect(PgComicVideo.prototype.save).toHaveBeenCalledTimes(1);
    expect(PgComicVideo.prototype.mark).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), "recoverable", expect.anything());
  });

  it("tolerates transient poll errors within threshold and recovers when vendor completes", async () => {
    vi.restoreAllMocks();
    setupRepoSpies();
    const provider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn()
        .mockRejectedValueOnce(new Error("ECONNRESET"))
        .mockRejectedValueOnce(new ProviderError("generation", "poll", "HTTP_ERROR", { httpStatus: 502 }))
        .mockResolvedValueOnce({ taskId: "vendor-1", status: "completed", url: "https://cdn.example.com/ok.mp4", progress: 100 }),
    };
    await runComicVideoGeneration({
      pool: makeLockPool(),
      media: {
        assertAvailable: () => {},
        upload: vi.fn(async (_req, _owner, _kind, save) => { await save({ id: uuid(99) } as never); }),
      } as never,
      provider: async () => provider,
      checkCredits: vi.fn(async () => null),
      download: vi.fn(async (_url, _opts, onBody) => { await onBody({ body: new ReadableStream() } as never); }) as never,
      pollIntervalMs: 1,
      cancelIntervalMs: 50,
      maxConsecutivePollErrors: 3,
    }, { id: uuid(51), userId: uuid(100) }, new AbortController().signal);

    expect(provider.poll).toHaveBeenCalledTimes(3);
    expect(PgComicVideo.prototype.output).toHaveBeenCalledWith(uuid(100), workItem.id, "https://cdn.example.com/ok.mp4");
    expect(PgComicVideo.prototype.mark).not.toHaveBeenCalled();
  });

  it("fails immediately on confirmed vendor failure or non-retryable 4xx poll errors", async () => {
    vi.restoreAllMocks();
    setupRepoSpies();
    const failedProvider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn(async () => ({ taskId: "vendor-1", status: "failed" as const, progress: 10, realPerson: true })),
    };
    await runComicVideoGeneration({
      pool: makeLockPool(),
      media: { assertAvailable: () => {} } as never,
      provider: async () => failedProvider,
      checkCredits: vi.fn(async () => null),
      pollIntervalMs: 1,
      cancelIntervalMs: 50,
    }, { id: uuid(52), userId: uuid(100) }, new AbortController().signal);
    expect(PgComicVideo.prototype.mark).toHaveBeenCalledWith(uuid(100), workItem.id, "failed", "REAL_PERSON_REJECTED");

    vi.restoreAllMocks();
    setupRepoSpies();
    const clientErrProvider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn(async () => {
        throw new ProviderError("generation", "poll", "HTTP_ERROR", { httpStatus: 404 });
      }),
    };
    await runComicVideoGeneration({
      pool: makeLockPool(),
      media: { assertAvailable: () => {} } as never,
      provider: async () => clientErrProvider,
      checkCredits: vi.fn(async () => null),
      pollIntervalMs: 1,
      cancelIntervalMs: 50,
      maxConsecutivePollErrors: 6,
    }, { id: uuid(53), userId: uuid(100) }, new AbortController().signal);
    expect(clientErrProvider.poll).toHaveBeenCalledTimes(1);
    expect(PgComicVideo.prototype.mark).toHaveBeenCalledWith(uuid(100), workItem.id, "recoverable", "VIDEO_RECOVERY_REQUIRED");
  });

  it("marks recoverable on sustained transient poll errors past threshold or cancellation", async () => {
    vi.restoreAllMocks();
    setupRepoSpies();
    const provider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn(async () => { throw new Error("network timeout"); }),
    };
    await runComicVideoGeneration({
      pool: makeLockPool(),
      media: { assertAvailable: () => {} } as never,
      provider: async () => provider,
      checkCredits: vi.fn(async () => null),
      pollIntervalMs: 1,
      cancelIntervalMs: 50,
      maxConsecutivePollErrors: 2,
    }, { id: uuid(54), userId: uuid(100) }, new AbortController().signal);
    expect(provider.poll).toHaveBeenCalledTimes(3);
    expect(PgComicVideo.prototype.mark).toHaveBeenCalledWith(uuid(100), workItem.id, "recoverable", "VIDEO_RECOVERY_REQUIRED");

    vi.restoreAllMocks();
    setupRepoSpies();
    const controller = new AbortController();
    const cancelProvider: VideoGenerationProvider = {
      create: vi.fn(),
      poll: vi.fn(async () => {
        controller.abort();
        return { taskId: "vendor-1", status: "processing" as const, progress: 20 };
      }),
    };
    await runComicVideoGeneration({
      pool: makeLockPool(),
      media: { assertAvailable: () => {} } as never,
      provider: async () => cancelProvider,
      checkCredits: vi.fn(async () => null),
      pollIntervalMs: 50,
      cancelIntervalMs: 50,
    }, { id: uuid(55), userId: uuid(100) }, controller.signal);
    expect(PgComicVideo.prototype.mark).toHaveBeenCalledWith(uuid(100), workItem.id, "recoverable", "VIDEO_PROCESSING_STOPPED");
  });
});
