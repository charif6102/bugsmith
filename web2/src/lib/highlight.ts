// A small Python highlighter for the code comparison. Line by line, carrying open triple-quoted
// strings from one line to the next, so each side of a diff can be coloured independently.

export type TokKind = "kw" | "str" | "num" | "com" | "fn" | "cls" | "bi" | "dec" | "self" | "op" | "txt";
export type Tok = { kind: TokKind; text: string };

const KEYWORDS = new Set(("False None True and as assert async await break class continue def del elif else except finally "
  + "for from global if import in is lambda nonlocal not or pass raise return try while with yield match case type").split(" "));
const BUILTINS = new Set(("abs all any bool bytes callable chr dict dir divmod enumerate filter float format frozenset getattr "
  + "hasattr hash hex id input int isinstance issubclass iter len list map max min next object open ord pow print property "
  + "range repr reversed round set setattr slice sorted staticmethod classmethod str sum super tuple type vars zip "
  + "Exception ValueError TypeError KeyError IndexError RuntimeError ZeroDivisionError AttributeError NotImplementedError").split(" "));

const STRING_START = /^([rRbBuUfF]{0,2})("""|'''|"|')/;
const NUMBER = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(\d[\d_]*)?\.?\d[\d_]*([eE][+-]?\d+)?j?)/;
const NAME = /^[A-Za-z_À-￿][\wÀ-￿]*/;

/** Reads a string body starting after its opening quote; returns where it ended (or -1 if still open). */
function scanString(line: string, from: number, quote: string): number {
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (line.startsWith(quote, i)) return i + quote.length;
  }
  return -1;
}

export function highlightLines(lines: string[]): Tok[][] {
  const out: Tok[][] = [];
  let open: string | null = null; // the triple quote still open from an earlier line
  for (const line of lines) {
    const toks: Tok[] = [];
    const push = (kind: TokKind, text: string) => {
      if (!text) return;
      const last = toks.at(-1);
      if (last && last.kind === kind) last.text += text; else toks.push({ kind, text });
    };
    let i = 0;
    if (open) {
      const end = scanString(line, 0, open);
      if (end < 0) { push("str", line); out.push(toks); continue; }
      push("str", line.slice(0, end));
      open = null;
      i = end;
    }
    let prevWord = "";
    while (i < line.length) {
      const rest = line.slice(i);
      const ch = line[i];
      if (ch === "#") { push("com", rest); break; }
      const s = STRING_START.exec(rest);
      if (s && (s[1] === "" || !/\w/.test(line[i - 1] ?? ""))) {
        const q = s[2];
        const end = scanString(line, i + s[0].length, q);
        if (end < 0) {
          push("str", rest);
          if (q.length === 3) open = q;
          break;
        }
        push("str", line.slice(i, end));
        i = end;
        prevWord = "";
        continue;
      }
      if (ch === "@" && line.slice(0, i).trim() === "") {
        const m = /^@[\w.]+/.exec(rest);
        if (m) { push("dec", m[0]); i += m[0].length; continue; }
      }
      const name = NAME.exec(rest);
      if (name) {
        const w = name[0];
        const kind: TokKind = prevWord === "def" ? "fn" : prevWord === "class" ? "cls" : KEYWORDS.has(w) ? "kw"
          : w === "self" || w === "cls" ? "self" : BUILTINS.has(w) ? "bi" : line[i + w.length] === "(" ? "fn" : "txt";
        push(kind, w);
        prevWord = w;
        i += w.length;
        continue;
      }
      const num = /\d|\./.test(ch) ? NUMBER.exec(rest) : null;
      if (num && num[0] && num[0] !== ".") { push("num", num[0]); i += num[0].length; prevWord = ""; continue; }
      push(/[=+\-*/%<>!&|^~:]/.test(ch) ? "op" : "txt", ch);
      if (ch.trim()) prevWord = "";
      i++;
    }
    out.push(toks);
  }
  return out;
}

export const isPython = (path: string) => /\.pyi?$/i.test(path);

const JS_KEYWORDS = new Set(("break case catch class const continue debugger default delete do else export extends false finally for "
  + "from function if import in instanceof let new null of return static super switch throw true try typeof undefined var void "
  + "while with yield async await interface type enum implements private protected public readonly as satisfies keyof declare").split(" "));
const JS_BUILTINS = new Set(("Array Object String Number Boolean Map Set Promise Math JSON Date Error TypeError RegExp Symbol "
  + "console window document globalThis parseInt parseFloat isNaN fetch require module process").split(" "));
const JS_NAME = /^[A-Za-z_$\u00C0-\uFFFF][\w$\u00C0-\uFFFF]*/;

/** JavaScript and TypeScript: // and block comments, '', "" and template strings (carried across lines). */
export function highlightJsLines(lines: string[]): Tok[][] {
  const out: Tok[][] = [];
  let open: "block" | "`" | null = null;
  for (const line of lines) {
    const toks: Tok[] = [];
    const push = (kind: TokKind, text: string) => {
      if (!text) return;
      const last = toks.at(-1);
      if (last && last.kind === kind) last.text += text; else toks.push({ kind, text });
    };
    let i = 0;
    if (open === "block") {
      const end = line.indexOf("*/");
      if (end < 0) { push("com", line); out.push(toks); continue; }
      push("com", line.slice(0, end + 2)); open = null; i = end + 2;
    } else if (open === "`") {
      const end = scanString(line, 0, "`");
      if (end < 0) { push("str", line); out.push(toks); continue; }
      push("str", line.slice(0, end)); open = null; i = end;
    }
    let prevWord = "";
    while (i < line.length) {
      const rest = line.slice(i);
      const ch = line[i];
      if (rest.startsWith("//")) { push("com", rest); break; }
      if (rest.startsWith("/*")) {
        const end = line.indexOf("*/", i + 2);
        if (end < 0) { push("com", rest); open = "block"; break; }
        push("com", line.slice(i, end + 2)); i = end + 2; continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        const end = scanString(line, i + 1, ch);
        if (end < 0) { push("str", rest); if (ch === "`") open = "`"; break; }
        push("str", line.slice(i, end)); i = end; prevWord = ""; continue;
      }
      if (ch === "@" && /^@\w/.test(rest)) { const m = /^@[\w.]+/.exec(rest)!; push("dec", m[0]); i += m[0].length; continue; }
      const name = JS_NAME.exec(rest);
      if (name) {
        const w = name[0];
        const kind: TokKind = prevWord === "function" ? "fn" : prevWord === "class" || prevWord === "interface" || prevWord === "new" ? "cls"
          : JS_KEYWORDS.has(w) ? "kw" : w === "this" ? "self" : JS_BUILTINS.has(w) ? "bi" : line[i + w.length] === "(" ? "fn" : "txt";
        push(kind, w); prevWord = w; i += w.length; continue;
      }
      const num = /\d/.test(ch) ? NUMBER.exec(rest) : null;
      if (num && num[0]) { push("num", num[0]); i += num[0].length; prevWord = ""; continue; }
      push(/[=+\-*/%<>!&|^~:?]/.test(ch) ? "op" : "txt", ch);
      if (ch.trim()) prevWord = "";
      i++;
    }
    out.push(toks);
  }
  return out;
}

export const languageOf = (path: string): "py" | "js" | null =>
  /\.pyi?$/i.test(path) ? "py" : /\.(js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i.test(path) ? "js" : null;

/** Colours for a file, or null when its language is not one Bugsmith colours. */
export function highlightFor(path: string, lines: string[]): Tok[][] | null {
  const lang = languageOf(path);
  return lang === "py" ? highlightLines(lines) : lang === "js" ? highlightJsLines(lines) : null;
}
