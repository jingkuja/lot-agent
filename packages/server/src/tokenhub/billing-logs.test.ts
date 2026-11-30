import { describe, expect, it, vi } from "vitest";
import { TokenhubBillingLogs } from "./billing-logs.js";

describe("TokenHub billing display rate", () => {
  it("reads the yuan exchange rate in USD mode without changing the settlement currency", async () => {
    const fetchStatus = vi.fn(async () => Response.json({
      success: true, data: { quota_display_type: "USD", quota_per_unit: 500_000, usd_exchange_rate: 7.1 },
    }));
    const gateway = new TokenhubBillingLogs("https://fixture.invalid/v1", fetchStatus);
    const signal = new AbortController().signal;

    await expect(gateway.units(signal)).resolves.toEqual({ quotaPerUnit: 500_000, currency: "USD", exchangeRate: 1 });
    await expect(gateway.usdToCnyRate(signal)).resolves.toBe(7.1);
    expect(fetchStatus).toHaveBeenCalledOnce();
  });

  it("retries a rate lookup after the gateway supplies an invalid rate", async () => {
    const status = (rate: number) => Response.json({ success: true, data: { usd_exchange_rate: rate } });
    const fetchStatus = vi.fn<typeof fetch>().mockResolvedValueOnce(status(0)).mockResolvedValueOnce(status(7.1));
    const gateway = new TokenhubBillingLogs("https://fixture.invalid/v1", fetchStatus);
    const signal = new AbortController().signal;

    await expect(gateway.usdToCnyRate(signal)).rejects.toThrow("TOKENHUB_BILLING_UNAVAILABLE");
    await expect(gateway.usdToCnyRate(signal)).resolves.toBe(7.1);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });
});
