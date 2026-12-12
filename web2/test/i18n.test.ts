import { test } from "node:test";
import assert from "node:assert/strict";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { es } from "@/i18n/es";

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

for (const [lang, dict] of [["fr", fr], ["es", es]] as const) {
  test(`${lang}: every text exists, is not empty, and keeps the same {placeholders} as English`, () => {
    const problems: string[] = [];
    for (const [key, text] of Object.entries(en)) {
      const other = (dict as Record<string, string>)[key];
      if (!other?.trim()) { problems.push(`${key}: missing or empty`); continue; }
      if (vars(text).join() !== vars(other).join()) problems.push(`${key}: {${vars(text)}} in English but {${vars(other)}} here`);
    }
    for (const key of Object.keys(dict)) if (!(key in en)) problems.push(`${key}: not in English`);
    assert.deepEqual(problems, []);
  });
}

test("French uses a narrow no-break space before : ; ? !", () => {
  const bad = Object.entries(fr).filter(([, s]) => / [:;?!](\s|$)/.test(s)).map(([k]) => k);
  assert.deepEqual(bad, []);
});
