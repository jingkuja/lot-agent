import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { AgentService } from "../services/agent-service.js";
import { loadServiceConfig } from "../services/service-config.js";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

describe("in-process task handlers", () => {
  it("starts without model credentials and saves a local download in a custom data directory", async () => {
    const data = await mkdtemp(join(tmpdir(), "lot local data "));
    vi.stubEnv("LOT_DATA_DIR", data);
    for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "IMAGE_GEN_API_KEY", "VIDEO_GEN_API_KEY", "PUBLIC_BASE_URL"]) {
      vi.stubEnv(key, "");
    }
    vi.stubEnv("LLM_DEFAULT", "anthropic");
    let service: AgentService | undefined;
    try {
      const config = await loadServiceConfig(root);
      service = new AgentService({ ...config, mcpConfigPath: join(data, "missing.json") });
      await service.init();
      const user = await service.db.upsertUserByExternalId({ externalUserId: 0, username: "local", apiKeys: [] });
      const { jobQueue, db } = service;
      const id = await jobQueue.enqueue("generation.redownload", {
        mediaType: "image", providerId: "removed-provider", modelId: "removed-model", sourceUrl: "data:image/png;base64,cGljdHVyZQ==",
      }, user.id);
      await vi.waitFor(async () => expect(await jobQueue.get(id)).toMatchObject({
        status: "succeeded", output: { assets: [expect.objectContaining({ mime: "image/png" })] },
      }));
      const { assetIds } = (await jobQueue.get(id))!.output as { assetIds: string[] };
      const asset = await db.getAsset(assetIds[0]);
      expect(asset?.user_id).toBe(user.id);
      expect(await readFile(join(data, "assets", asset!.storage_key), "utf8")).toBe("picture");
    } finally {
      await service?.shutdown();
      vi.unstubAllEnvs();
      await rm(data, { recursive: true, force: true });
    }
  });
});
