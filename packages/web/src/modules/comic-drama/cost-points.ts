import { createContext } from "react";
import type { ComicCurrencyAmount } from "@lot-agent/core/comic-drama";
import { POINTS_PER_YUAN } from "../../lib/points.js";

export const ComicUsdRateContext = createContext<number | null>(null);

export function formatComicPoints(points: number, locale: string): string {
  // Remove floating-point noise from currency conversion, division and addition before rounding up.
  const hundredths = Math.ceil(Number((points * 100).toPrecision(15)));
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(hundredths / 100);
}

export function comicCurrencyPoints(entries: readonly ComicCurrencyAmount[], usdToCnyRate: number | null): number | null {
  let yuanMicros = 0;
  let dollarMicros = 0;
  for (const { currency, amountMicros } of entries) {
    if (currency === "USD") dollarMicros += amountMicros;
    else yuanMicros += amountMicros;
  }
  if (dollarMicros !== 0 && usdToCnyRate === null) return null;
  return (yuanMicros + dollarMicros * (usdToCnyRate ?? 0)) / (1_000_000 / POINTS_PER_YUAN);
}
