// Line-by-line comparison of two versions of a file, shaped for a side-by-side view.

export type Side = { n: number; text: string; kind: "same" | "del" | "add"; hl?: [number, number] };
export type Row = { left: Side | null; right: Side | null };
export type Block = { kind: "rows"; rows: Row[] } | { kind: "gap"; rows: Row[] };

const split = (s: string | null) => (s == null ? [] : s.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));

/** The edit script between two line lists: "=" keep, "-" removed from a, "+" added from b. */
function ops(a: string[], b: string[]): ("=" | "-" | "+")[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const ma = a.slice(start, endA), mb = b.slice(start, endB);
  const mid: ("=" | "-" | "+")[] = [];
  if (ma.length * mb.length > 4_000_000) {
    // too big to compare line by line in the browser: show it as one replaced block
    mid.push(...ma.map(() => "-" as const), ...mb.map(() => "+" as const));
  } else {
    // longest common subsequence, filled from the end
    const w = mb.length + 1;
    const lcs = new Uint32Array((ma.length + 1) * w);
    for (let i = ma.length - 1; i >= 0; i--)
      for (let j = mb.length - 1; j >= 0; j--)
        lcs[i * w + j] = ma[i] === mb[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < ma.length || j < mb.length) {
      if (i < ma.length && j < mb.length && ma[i] === mb[j]) { mid.push("="); i++; j++; }
      else if (j < mb.length && (i === ma.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) { mid.push("+"); j++; }
      else { mid.push("-"); i++; }
    }
  }
  return [...Array(start).fill("="), ...mid, ...Array(a.length - endA).fill("=")];
}

/** Marks the part of a changed line that really differs, so the eye goes straight to it. */
function highlight(del: Side, add: Side) {
  const a = del.text, b = add.text;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  if (p === 0 && s === 0) return; // the whole line changed: the row colour says enough
  if (a.length - s > p) del.hl = [p, a.length - s];
  if (b.length - s > p) add.hl = [p, b.length - s];
}

/** Rows for a side-by-side view: removed lines on the left facing the lines that replaced them on the right. */
export function compareRows(before: string | null, after: string | null): Row[] {
  const a = split(before), b = split(after);
  const rows: Row[] = [];
  let i = 0, j = 0, dels: Side[] = [], adds: Side[] = [];
  const flush = () => {
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      const left = dels[k] ?? null, right = adds[k] ?? null;
      if (left && right) highlight(left, right);
      rows.push({ left, right });
    }
    dels = []; adds = [];
  };
  for (const op of ops(a, b)) {
    if (op === "=") { flush(); rows.push({ left: { n: i + 1, text: a[i], kind: "same" }, right: { n: j + 1, text: b[j], kind: "same" } }); i++; j++; }
    else if (op === "-") { dels.push({ n: i + 1, text: a[i], kind: "del" }); i++; }
    else { adds.push({ n: j + 1, text: b[j], kind: "add" }); j++; }
  }
  flush();
  return rows;
}

/** Hides long runs of unchanged lines, keeping a few lines of context around each change. */
export function collapse(rows: Row[], context = 3): Block[] {
  const changed = rows.map((r) => r.left?.kind !== "same" || r.right?.kind !== "same");
  const keep = rows.map((_, k) => {
    for (let d = -context; d <= context; d++) if (changed[k + d]) return true;
    return false;
  });
  const blocks: Block[] = [];
  rows.forEach((r, k) => {
    const kind = keep[k] ? "rows" : "gap";
    const last = blocks.at(-1);
    if (last && last.kind === kind) last.rows.push(r);
    else blocks.push({ kind, rows: [r] });
  });
  // a gap of one or two lines costs more space as a button than as the lines themselves
  return blocks.map((b) => (b.kind === "gap" && b.rows.length <= 2 ? { kind: "rows", rows: b.rows } : b));
}

export const countChanges = (rows: Row[]) => ({
  added: rows.filter((r) => r.right?.kind === "add").length,
  removed: rows.filter((r) => r.left?.kind === "del").length,
});
