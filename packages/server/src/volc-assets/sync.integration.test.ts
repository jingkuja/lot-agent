import { expect, it, vi } from "vitest";
import { DB } from "../db/database.js";
import { VolcAssetsClient } from "./client.js";
import { resolveSeedanceReference } from "./references.js";
import { startVolcAssetSync } from "./sync.js";

it("reconciles an uncertain Ark create in SQLite and deletes the remote asset when its local file is removed", async () => {
  vi.useFakeTimers();
  vi.stubEnv("PUBLIC_BASE_URL", "https://files.example");
  vi.stubEnv("SEEDANCE_USE_ASSET_URLS", undefined);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("unexpected network request"); }));
  const db = new DB({ path: ":memory:" });
  const resolveConfig = async () => ({ enabled: true, baseUrl: "https://api.example", apiKey: "demo" });
  vi.spyOn(VolcAssetsClient.prototype, "findGroup").mockResolvedValue("group");
  const create = vi.spyOn(VolcAssetsClient.prototype, "createAsset").mockRejectedValue(new Error("timeout"));
  const find = vi.spyOn(VolcAssetsClient.prototype, "findAsset").mockResolvedValue("remote");
  vi.spyOn(VolcAssetsClient.prototype, "status").mockResolvedValue("Active");
  const remove = vi.spyOn(VolcAssetsClient.prototype, "deleteAsset").mockResolvedValue(undefined);
  const url = "/static/uploads/clip.mp4";
  let stop: (() => Promise<void>) | undefined;
  try {
    await db.migrate();
    await db.pool.query("INSERT INTO users(id,username) VALUES('owner','test')");
    await db.pool.query(`INSERT INTO assets(id,user_id,type,mime,storage_key,url)
      VALUES('local','owner','upload','video/mp4','clip.mp4',?)`, [url]);
    stop = startVolcAssetSync(db, resolveConfig);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(create).toHaveBeenCalledOnce();
    expect((await db.pool.query("SELECT state FROM volc_assets")).rows).toEqual([{ state: "creating" }]);
    await stop();
    stop = startVolcAssetSync(db, resolveConfig);
    await vi.advanceTimersByTimeAsync(62_000);
    expect(find).toHaveBeenCalledWith("local", "group");
    expect(create).toHaveBeenCalledOnce();
    await expect(resolveSeedanceReference(db, "owner", url)).resolves.toBe("asset://remote");
    await expect(resolveSeedanceReference(db, "other", "asset://remote")).rejects.toThrow("素材不存在");
    await db.pool.query("DELETE FROM assets WHERE id='local'");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(remove).toHaveBeenCalledWith("remote");
    expect((await db.pool.query("SELECT * FROM volc_assets")).rows).toEqual([]);
  } finally {
    await stop?.();
    await db.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
