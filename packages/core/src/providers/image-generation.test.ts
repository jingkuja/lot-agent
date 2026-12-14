import { describe, it, expect } from "vitest";
import { MockImageGenerationProvider } from "./image-generation.js";

describe("MockImageGenerationProvider", () => {
  it("ramps progress then completes with a data: image url", async () => {
    let t = 0;
    const p = new MockImageGenerationProvider(1000, () => t);
    const created = await p.create({ prompt: "菊花" });
    expect(created.status).toBe("queued");
    t = 500;
    const mid = await p.poll(created.taskId);
    expect(mid.status).toBe("processing");
    expect(mid.progress).toBe(50);
    t = 1000;
    const done = await p.poll(created.taskId);
    expect(done.status).toBe("completed");
    expect(done.url?.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(done.urls).toEqual([done.url]);
  });

  it("returns failed for an unknown task id", async () => {
    const p = new MockImageGenerationProvider(1000, () => 0);
    const r = await p.poll("does-not-exist");
    expect(r.status).toBe("failed");
  });
});
