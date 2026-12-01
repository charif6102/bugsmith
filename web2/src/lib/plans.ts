import * as React from "react";
import { loadPlans } from "./api";
import type { Plan } from "./types";

let cache: Promise<{ plans: Plan[]; costPerAttempt: Record<string, number> }> | null = null;

/** The plans and credit prices, fetched once per page load. */
export function usePlans() {
  const [data, setData] = React.useState<{ plans: Plan[]; costPerAttempt: Record<string, number> } | null>(null);
  React.useEffect(() => {
    cache ??= loadPlans();
    cache.then(setData, () => { cache = null; });
  }, []);
  return data;
}

/** Credits are for cloud AI models; the offline test model and local Ollama models are free. */
export const isPaidModel = (m: string) => !/^(mock|ollama)\//.test(m.trim());
export const priceText = (cents: number, lang: string) =>
  new Intl.NumberFormat(lang, { style: "currency", currency: "EUR", maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
