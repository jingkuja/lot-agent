import { describe, expect, it, vi } from "vitest";
import { campaignSelectedAssets } from "./0015-campaign-selected-assets.js";
import { migrations } from "./legacy.js";

describe("campaign selected assets migration", () => {
  it("adds selected_assets onto marketing campaigns", async () => {
    const query = vi.fn(async (_sql: string, _params: any[]) => ({ rows: [] }));
    await campaignSelectedAssets.up({ query } as any);
    expect(campaignSelectedAssets.version).toBe(15);
    expect(migrations).toContain(campaignSelectedAssets);
    expect(String(query.mock.calls[0]?.[0])).toContain("selected_assets");
  });
});
