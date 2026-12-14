import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProductRoutes } from "./product.js";

beforeEach(() => vi.stubEnv("globle", undefined));
afterEach(() => vi.unstubAllEnvs());

describe("public product links", () => {
  it("exposes only the configured public destinations", async () => {
    vi.stubEnv("LOT_AGENT_PUBLIC_URL", "https://claw.example.com/");
    const res = await createProductRoutes().request("/");
    expect(await res.json()).toEqual({
      globle: 0, showCompliance: true, webUrl: "https://claw.example.com/",
    });
  });

  it("adds the switches it is given", async () => {
    const res = await createProductRoutes(() => ({ customFlag: true })).request("/");
    expect(await res.json()).toMatchObject({ customFlag: true });
  });

  it.each([
    "javascript:alert(1)",
    "https://secret:password@example.com",
    "broken",
    "https://example.com/?token=secret",
  ])("rejects unsafe public configuration %s", async (value) => {
    vi.stubEnv("LOT_AGENT_PUBLIC_URL", value);
    const res = await createProductRoutes().request("/");
    expect((await res.json() as { webUrl: string }).webUrl).toBe("https://todoucloud.com/");
  });
});

describe("international interface environment flag", () => {
  it.each([undefined, "", "0", "-1", "invalid", "Infinity", "NaN"])("keeps domestic mode for globle=%s", async (value) => {
    vi.stubEnv("globle", value);
    const res = await createProductRoutes().request("/");
    expect((await res.json() as { globle: number }).globle).toBe(0);
  });
  it.each(["1", "2", "0.5", " 3 "])("enables international mode for globle=%s", async (value) => {
    vi.stubEnv("globle", value);
    const res = await createProductRoutes().request("/");
    expect((await res.json() as { globle: number }).globle).toBe(1);
  });
  it.each([[undefined, true], ["", true], ["0", true], ["1", false], ["2", false], ["-1", false], ["invalid", false]])(
    "sets compliance visibility for globle=%s", async (value, showCompliance) => {
      vi.stubEnv("globle", value);
      const res = await createProductRoutes().request("/");
      expect((await res.json() as { showCompliance: boolean }).showCompliance).toBe(showCompliance);
    },
  );
});
