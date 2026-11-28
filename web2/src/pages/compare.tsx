import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OutcomeBadge } from "@/components/outcome";
import { PageHead } from "./page-head";
import { useI18n, type Key } from "@/i18n";
import { loadCompare } from "@/lib/api";
import { agentName, taskTitle } from "@/lib/format";
import type { CompareResult, Overview, Run } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ComparePage({ ov, onOpen }: { ov: Overview; onOpen: (c: string, t: string) => void }) {
  const { t } = useI18n();
  const configs = ov.summary.map((s) => s.config);
  const [a, setA] = React.useState(configs[0]);
  const [b, setB] = React.useState(configs[1] ?? configs[0]);
  const [res, setRes] = React.useState<CompareResult | null>(null);
  const [ties, setTies] = React.useState(false);

  React.useEffect(() => { loadCompare(ov, a, b).then(setRes); }, [ov, a, b]);

  const side = (run: Run | null, config: string, win: boolean, task: string) =>
    run ? (
      <button onClick={() => onOpen(config, task)} aria-label={t("compare.open", { agent: agentName(config, t), task })}
        className={cn("flex w-full items-center justify-center rounded-2xl border px-3 py-2.5 transition hover:bg-muted/60", win ? "border-foreground/70 bg-muted" : "border-border")}>
        <OutcomeBadge outcome={run.outcome} extra={`${run.hiddenPassed}/${run.hiddenTotal}`} />
      </button>
    ) : <div className="rounded-2xl border border-dashed px-3 py-2.5 text-center text-xs text-muted-foreground">{t("compare.noRun")}</div>;

  const picker = (label: string, value: string, set: (v: string) => void, id: string) => (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={set}>
        <SelectTrigger id={id} className="w-72"><SelectValue /></SelectTrigger>
        <SelectContent>{configs.map((c) => <SelectItem key={c} value={c}>{agentName(c, t)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );

  const rows = res?.rows.filter((r) => ties || r.winner !== "tie") ?? [];
  return (
    <div className="pb-16">
      <PageHead title={t("compare.title")} lede={t("compare.lede")} />
      <div className="mb-6 flex flex-wrap gap-4">
        {picker(t("compare.a"), a, setA, "cmp-a")}
        {picker(t("compare.b"), b, setB, "cmp-b")}
      </div>
      {res && (
        <Card className="gap-5">
          <CardContent className="grid gap-5">
            <p className="text-lg">{t("compare.score", { a: agentName(a, t), wa: res.wins.a, b: agentName(b, t), wb: res.wins.b, tie: res.wins.tie })}</p>
            <ul className="grid gap-2">
              {rows.map((r) => (
                <li key={r.task} className="grid items-center gap-2 sm:grid-cols-[1fr_minmax(0,1.3fr)_1fr]">
                  <div className="order-2 sm:order-1">{side(r.a, a, r.winner === "a", r.task)}</div>
                  <div className="order-1 text-center text-sm sm:order-2">
                    <div className="font-medium">{taskTitle(r.task, t)}</div>
                    <code className="font-mono text-xs text-muted-foreground">{r.task}</code>
                  </div>
                  <div className="order-3">{side(r.b, b, r.winner === "b", r.task)}</div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {res.wins.tie > 0 && (
                <Button variant="link" className="px-0" onClick={() => setTies(!ties)}>
                  {ties ? t("compare.hideTies") : t("compare.showTies", { n: res.wins.tie })}
                </Button>
              )}
              <span className="text-xs text-muted-foreground">{t(`compare.engine.${res.engine}` as Key)}</span>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
