import { describe, expect, it } from "vitest";
import type { ComicCurrencyAmount } from "@lot-agent/core/comic-drama";
import { comicCurrencyPoints, formatComicPoints } from "./cost-points.js";

describe("comic cost points", () => {
  it.each([
    [0, "0.00"], [100, "100.00"], [1.13, "1.13"], [1.131, "1.14"], [1.1301, "1.14"], [0.000001, "0.01"],
    [0.1 + 0.2, "0.30"], [0.1 * 7, "0.70"],
  ])("formats %s as %s", (points, expected) => {
    expect(formatComicPoints(points, "zh")).toBe(expected);
    expect(formatComicPoints(points, "en")).toBe(expected);
  });

  it("combines CNY and converted USD before rounding the total", () => {
    const entries: ComicCurrencyAmount[] = [{ currency: "CNY", amountMicros: 5_000 }, { currency: "USD", amountMicros: 8_000 }];
    const points = comicCurrencyPoints(entries, 7.1);
    expect(points).toBeCloseTo(6.18);
    expect(formatComicPoints(points!, "en")).toBe("6.18");

    const tiny: ComicCurrencyAmount[] = [{ currency: "CNY", amountMicros: 1 }, { currency: "USD", amountMicros: 1 }];
    expect(formatComicPoints(comicCurrencyPoints(tiny, 7.1)!, "zh")).toBe("0.01");
  });

  it("only needs a rate for nonzero USD amounts", () => {
    expect(comicCurrencyPoints([{ currency: "CNY", amountMicros: 1_000_000 }], null)).toBe(100);
    expect(comicCurrencyPoints([{ currency: "USD", amountMicros: 0 }], null)).toBe(0);
    expect(comicCurrencyPoints([{ currency: "USD", amountMicros: 100_000 }], null)).toBeNull();
  });
});
