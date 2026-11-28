import * as React from "react";
import { en, type Dict } from "./en";
import { fr } from "./fr";
import { es } from "./es";

export type Lang = "en" | "fr" | "es";
export const LANGS: { code: Lang; label: string; short: string }[] = [
  { code: "en", label: "English", short: "EN" },
  { code: "fr", label: "Français", short: "FR" },
  { code: "es", label: "Español", short: "ES" },
];
const DICTS: Record<Lang, Dict> = { en, fr, es };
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
  const [lang, setLangState] = React.useState<Lang>(initialLang);
  React.useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const value = React.useMemo<Ctx>(() => {
    const dict = DICTS[lang];
    const nf = new Map<number, Intl.NumberFormat>();
    return {
      lang,
      setLang: (l) => { setLangState(l); try { localStorage.setItem("bugsmith.lang", l); } catch { /* ignore */ } },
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
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export function useI18n(): Ctx {
  const c = React.useContext(I18n);
  if (!c) throw new Error("useI18n outside I18nProvider");
  return c;
}
