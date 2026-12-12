import * as React from "react";
import { en, type Dict } from "./en";

export type Lang = "en" | "fr" | "es";
export const LANGS: { code: Lang; label: string; short: string }[] = [
  { code: "en", label: "English", short: "EN" },
  { code: "fr", label: "Français", short: "FR" },
  { code: "es", label: "Español", short: "ES" },
];
// English is built in; French and Spanish are downloaded only by visitors who use them.
const LOADERS: Record<Exclude<Lang, "en">, () => Promise<Dict>> = {
  fr: () => import("./fr").then((m) => m.fr),
  es: () => import("./es").then((m) => m.es),
};
const loaded: Partial<Record<Lang, Dict>> = { en };
export type Key = keyof Dict;
type Vars = Record<string, string | number>;

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem("bugsmith.lang");
    if (saved === "en" || saved === "fr" || saved === "es") return saved;
  } catch { /* storage can be blocked */ }
  const nav = (navigator.languages?.[0] || navigator.language || "en").slice(0, 2).toLowerCase();
  return nav === "fr" || nav === "es" ? nav : "en";
}

interface Ctx { lang: Lang; setLang: (l: Lang) => void; t: (k: Key, vars?: Vars) => string; num: (n: number, digits?: number) => string; }
const I18n = React.createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [wanted, setWanted] = React.useState<Lang>(initialLang);
  // The language on screen: switches once its words have arrived (no flash of English).
  const [lang, setLangState] = React.useState<Lang | null>(() => (loaded[wanted] ? wanted : null));
  React.useEffect(() => {
    if (loaded[wanted]) { setLangState(wanted); return; }
    let live = true;
    LOADERS[wanted as Exclude<Lang, "en">]().then((d) => { loaded[wanted] = d; if (live) setLangState(wanted); }, () => { if (live) setLangState("en"); });
    return () => { live = false; };
  }, [wanted]);
  React.useEffect(() => { if (lang) document.documentElement.lang = lang; }, [lang]);
  const value = React.useMemo<Ctx | null>(() => {
    if (!lang) return null;
    const dict = loaded[lang] ?? en;
    const nf = new Map<number, Intl.NumberFormat>();
    return {
      lang,
      setLang: (l) => { setWanted(l); try { localStorage.setItem("bugsmith.lang", l); } catch { /* ignore */ } },
      t: (k, vars) => {
        const s = dict[k] ?? en[k] ?? String(k);
        return vars ? s.replace(/\{(\w+)\}/g, (_, v) => (v in vars ? String(vars[v]) : `{${v}}`)) : s;
      },
      num: (n, digits = 0) => {
        if (!nf.has(digits)) nf.set(digits, new Intl.NumberFormat(lang, { maximumFractionDigits: digits }));
        return nf.get(digits)!.format(n);
      },
    };
  }, [lang]);
  if (!value) return null; // a French or Spanish visitor's words are still downloading (a few milliseconds)
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export function useI18n(): Ctx {
  const c = React.useContext(I18n);
  if (!c) throw new Error("useI18n outside I18nProvider");
  return c;
}
