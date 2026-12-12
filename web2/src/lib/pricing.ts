import * as React from "react";
import { loadPricing } from "./api";
import { isPaidModel } from "./plans";
import type { Pricing } from "./types";

/** Same numbers as the server; used until /api/pricing answers, and on the read-only copy of the site. */
export const DEFAULT_PRICING: Pricing = {
  perAttempt: { solo: 1, team: 3 },
  sizeTiers: [{ upTo: 300, units: 1 }, { upTo: 1000, units: 2 }, { upTo: 3000, units: 3 }, { upTo: 10000, units: 5 }, { upTo: null, units: 8 }],
};

let cache: Promise<Pricing> | null = null;
export function usePricing() {
  const [data, setData] = React.useState<Pricing>(DEFAULT_PRICING);
  React.useEffect(() => {
    cache ??= loadPricing();
    cache.then(setData, () => { cache = null; });
  }, []);
  return data;
}

/** Source files a fix is priced by: Python, JavaScript and TypeScript (same rule as the server). */
export const CODE_FILE = /\.(py|js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;

/** Non-blank lines of code: what a fix is priced by. */
export const codeLines = (files: { path: string; content: string }[]) =>
  files.reduce((n, f) => n + (CODE_FILE.test(f.path) ? f.content.split("\n").filter((l) => l.trim()).length : 0), 0);
export const pythonLines = codeLines; // older name

export function fixPrice(pricing: Pricing, model: string, team: boolean, lines: number) {
  if (!isPaidModel(model)) return 0;
  const tier = pricing.sizeTiers.find((t) => t.upTo == null || lines <= t.upTo) ?? pricing.sizeTiers.at(-1)!;
  return (team ? pricing.perAttempt.team : pricing.perAttempt.solo) * tier.units;
}
