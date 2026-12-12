import * as React from "react";
import { Check, ChevronsUpDown, Copy, Download, FileCode2, FoldVertical, UnfoldVertical } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { collapse, compareRows, countChanges, type Row, type Side } from "@/lib/linediff";
import { highlightFor, type Tok } from "@/lib/highlight";
import { download } from "@/lib/zip";
import { cn } from "@/lib/utils";

const ROW_BG = { same: "", del: "bg-wrong/10", add: "bg-pass/12" } as const;
const MARK_BG = { same: "", del: "bg-wrong/30 rounded-[3px]", add: "bg-pass/35 rounded-[3px]" } as const;
const SIGN = { same: " ", del: "−", add: "+" } as const;

/** Cuts coloured tokens at the edges of the changed part, so both colourings can apply. */
function pieces(toks: Tok[], hl?: [number, number]) {
  const out: { tok: Tok; marked: boolean }[] = [];
  let at = 0;
  for (const tok of toks) {
    const cuts = [0, tok.text.length];
    if (hl) for (const edge of hl) if (edge > at && edge < at + tok.text.length) cuts.push(edge - at);
    cuts.sort((x, y) => x - y);
    for (let k = 0; k < cuts.length - 1; k++) {
      const text = tok.text.slice(cuts[k], cuts[k + 1]);
      if (text) out.push({ tok: { kind: tok.kind, text }, marked: !!hl && at + cuts[k] >= hl[0] && at + cuts[k] < hl[1] });
    }
    at += tok.text.length;
  }
  return out;
}

function Code({ side, toks }: { side: Side; toks?: Tok[] }) {
  const parts = pieces(toks ?? [{ kind: "txt", text: side.text }], side.hl);
  if (!parts.length) return <> </>;
  // consecutive pieces inside the changed part share one highlight, so it reads as a single block
  const groups: { marked: boolean; parts: typeof parts }[] = [];
  for (const p of parts) {
    const last = groups.at(-1);
    if (last && last.marked === p.marked) last.parts.push(p); else groups.push({ marked: p.marked, parts: [p] });
  }
  const spans = (ps: typeof parts) => ps.map((p, i) =>
    <span key={i} className={p.tok.kind === "txt" || p.tok.kind === "op" ? undefined : `tok-${p.tok.kind}`}>{p.tok.text}</span>);
  return <>{groups.map((g, i) => g.marked
    ? <mark key={i} className={cn("text-inherit [box-decoration-break:clone]", MARK_BG[side.kind])}>{spans(g.parts)}</mark>
    : <React.Fragment key={i}>{spans(g.parts)}</React.Fragment>)}</>;
}

/** One side of a row: line number, a +/− sign (so colour is never the only clue), then the code. */
function Cell({ side, edge, toks }: { side: Side | null; edge?: boolean; toks?: Tok[][] }) {
  if (!side) return <><span className={cn("bg-muted/50", edge && "border-l")} /><span className="bg-muted/50" /></>;
  return (
    <>
      <span className={cn("select-none px-2 text-right text-muted-foreground/70 tabular-nums", ROW_BG[side.kind], edge && "border-l")}>
        {side.n}<span className={cn("ml-1.5 inline-block w-2", side.kind === "del" ? "text-wrong" : "text-pass")}>{SIGN[side.kind]}</span>
      </span>
      <span className={cn("pr-3 whitespace-pre-wrap break-all", ROW_BG[side.kind])}><Code side={side} toks={toks?.[side.n - 1]} /></span>
    </>
  );
}

function Gap({ count, onOpen }: { count: number; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onOpen}
      className="col-span-full flex items-center justify-center gap-2 border-y border-dashed bg-muted/40 py-1.5 font-sans text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground">
      <ChevronsUpDown className="size-3.5" /> {t("compare.hidden", { n: count })}
    </button>
  );
}

/** Before and after a fix, side by side: removed lines in red on the left, new lines in green on the right. */
export function CodeCompare({ path, before, after }: { path: string; before: string | null; after: string | null }) {
  const { t } = useI18n();
  const rows = React.useMemo(() => compareRows(before, after), [before, after]);
  const blocks = React.useMemo(() => collapse(rows), [rows]);
  const { added, removed } = countChanges(rows);
  // colour each version on its own, so strings and comments that span lines stay right
  const colours = React.useMemo(() => {
    const left = highlightFor(path, (before ?? "").replace(/\r\n/g, "\n").split("\n"));
    const right = highlightFor(path, (after ?? "").replace(/\r\n/g, "\n").split("\n"));
    return left && right ? { left, right } : null;
  }, [path, before, after]);
  const [open, setOpen] = React.useState<Set<number>>(new Set());
  const [whole, setWhole] = React.useState(false);
  const hasGaps = blocks.some((b) => b.kind === "gap");
  const [copied, setCopied] = React.useState(false);
  const name = path.split("/").pop() || path;

  const visible = (fn: (r: Row, key: string) => React.ReactNode) => blocks.map((b, bi) =>
    b.kind === "gap" && !whole && !open.has(bi)
      ? <Gap key={bi} count={b.rows.length} onOpen={() => setOpen((s) => new Set(s).add(bi))} />
      : b.rows.map((r, ri) => fn(r, `${bi}-${ri}`)));

  async function copy() {
    try {
      await navigator.clipboard.writeText(after ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { toast.error(t("compare.copyFailed")); }
  }

  return (
    <section className="overflow-hidden rounded-2xl border bg-card">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
        <div className="flex min-w-0 basis-full items-center gap-3 sm:basis-auto sm:flex-1">
          <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
          <h3 className="min-w-0 flex-1 truncate font-mono text-sm font-medium" title={path}>{path}</h3>
          <span className="shrink-0 font-mono text-xs"><span className="text-wrong">−{removed}</span> <span className="text-pass">+{added}</span></span>
        </div>
        {after != null && (
          <div className="flex flex-wrap gap-1.5">
            {hasGaps && <Button size="sm" variant="outline" onClick={() => setWhole((w) => !w)} aria-pressed={whole}>
              {whole ? <FoldVertical /> : <UnfoldVertical />} {whole ? t("compare.changesOnly") : t("compare.wholeFile")}</Button>}
            <Button size="sm" variant="outline" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? t("compare.copied") : t("compare.copy")}</Button>
            <Button size="sm" variant="outline" onClick={() => download(name, new Blob([after], { type: "text/plain" }))}><Download /> {t("compare.download")}</Button>
          </div>
        )}
      </header>
      {before == null && <p className="border-b bg-pass/10 px-4 py-2 text-sm">{t("compare.newFile")}</p>}
      {after == null && <p className="border-b bg-wrong/10 px-4 py-2 text-sm">{t("compare.deletedFile")}</p>}

      {/* wide screens: two columns */}
      <div className="hidden max-h-[44rem] overflow-auto font-mono text-[13px] leading-6 md:block">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
          <div className="sticky top-0 z-10 col-span-2 border-b bg-card/95 px-3 py-1.5 font-sans text-xs font-medium text-muted-foreground backdrop-blur">{t("compare.before")}</div>
          <div className="sticky top-0 z-10 col-span-2 border-b border-l bg-card/95 px-3 py-1.5 font-sans text-xs font-medium text-muted-foreground backdrop-blur">{t("compare.after")}</div>
          {visible((r, key) => <React.Fragment key={key}><Cell side={r.left} toks={colours?.left} /><Cell side={r.right} edge toks={colours?.right} /></React.Fragment>)}
        </div>
      </div>

      {/* phones: one column, each removed line followed by the line that replaced it */}
      <div className="max-h-[32rem] overflow-auto font-mono text-[12.5px] leading-6 md:hidden">
        <div className="grid grid-cols-[auto_minmax(0,1fr)]">
          {visible((r, key) => r.left?.kind === "same"
            ? <React.Fragment key={key}><Cell side={r.right} toks={colours?.right} /></React.Fragment>
            : <React.Fragment key={key}>{r.left && <Cell side={r.left} toks={colours?.left} />}{r.right && <Cell side={r.right} toks={colours?.right} />}</React.Fragment>)}
        </div>
      </div>
    </section>
  );
}
