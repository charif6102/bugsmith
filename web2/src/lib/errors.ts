import type { Key } from "@/i18n";
import { ApiError } from "./api";

type T = (k: Key, v?: Record<string, string | number>) => string;

/** Turns any API failure into a sentence in the current language. */
export function errorText(e: unknown, t: T): string {
  const code = e instanceof ApiError ? e.code : "network";
  const key = `err.${code}` as Key;
  const s = t(key);
  return s === key ? t("err.generic", { code }) : s;
}

export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : "network");
