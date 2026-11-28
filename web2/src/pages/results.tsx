import { Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Legend, OutcomeIcon } from "@/components/outcome";
import { PageHead } from "./page-head";
import { useI18n, type Key } from "@/i18n";
import { useCountUp, useInView } from "@/lib/hooks";
import { OUTCOME_STYLE, agentName, compact, isTeam, modelName, taskTitle } from "@/lib/format";
import type { Overview, Summary } from "@/lib/types";
import { cn } from "@/lib/utils";

function Stat({ label, help, value }: { label: string; help: string; value: string }) {
  return (
    <div className="rounded-2xl bg-muted/60 px-4 py-3">
      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        <Tooltip>
          <TooltipTrigger asChild><button aria-label={help} className="rounded-full"><Info className="size-3.5" /></button></TooltipTrigger>
          <TooltipContent>{help}</TooltipContent>
        </Tooltip>
      </dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function AgentCard({ s, ov, seen, onOpen }: { s: Summary; ov: Overview; seen: boolean; onOpen: (c: string, t: string) => void }) {
  const { t, num } = useI18n();
  const rate = useCountUp(s.rate, seen);
  return (
    <Card className="gap-5">
      <CardHeader className="grid-cols-[1fr_auto]">
        <div>
          <CardTitle>{agentName(s.config, t)}</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{isTeam(s.config) ? t("agent.teamDesc") : t("agent.soloDesc")}</p>
        </div>
        <div className="text-right">
          <div className="text-4xl font-semibold tracking-tight tabular-nums">{num(rate, 1)}%</div>
          <div className="text-xs text-muted-foreground">{t("results.ofFixed", { resolved: s.resolved, total: s.total })}</div>
        </div>
      </CardHeader>
      <CardContent className="grid gap-5">
        <ul className="grid grid-cols-5 gap-1.5 sm:grid-cols-[repeat(15,minmax(0,1fr))]">
          {ov.tasks.map((task, i) => {
            const r = ov.runs.find((x) => x.config === s.config && x.task === task.id);
            const label = `${taskTitle(task.id, t, task.title)}: ${r ? t(`outcome.${r.outcome}` as Key) : t("outcome.none")}`;
            return (
              <li key={task.id}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    {r ? (
                      <button onClick={() => onOpen(s.config, task.id)} aria-label={label}
                        className={cn("flex h-9 w-full items-center justify-center rounded-lg transition hover:ring-2 hover:ring-ring/50",
                          seen ? OUTCOME_STYLE[r.outcome].bg : "bg-muted")}
                        style={{ transitionDelay: seen ? `${i * 40}ms` : undefined, transitionProperty: "background-color, box-shadow", transitionDuration: "500ms" }}>
                        <OutcomeIcon outcome={r.outcome} className={cn("size-3.5 text-white/90 transition-opacity", seen ? "opacity-100" : "opacity-0")} />
                      </button>
                    ) : (
                      <span aria-label={label} className="block h-9 w-full rounded-lg bg-[repeating-linear-gradient(135deg,var(--muted)_0_5px,var(--border)_5px_10px)]" />
                    )}
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Stat label={t("results.hidden")} help={t("results.hiddenHelp")} value={`${num(s.hiddenRate, 1)}%`} />
          <Stat label={t("results.precision")} help={t("results.precisionHelp")} value={s.selfCheckPrecision == null ? "–" : `${num(s.selfCheckPrecision, 1)}%`} />
          <Stat label={t("results.calls")} help={t("results.callsHelp")} value={num(s.avgSteps, 1)} />
          <Stat label={t("results.tokens")} help={t("results.tokensHelp")} value={compact(s.tokens)} />
        </dl>
      </CardContent>
    </Card>
  );
}

export function ResultsPage({ ov, onOpen }: { ov: Overview; onOpen: (c: string, t: string) => void }) {
  const { t, num } = useI18n();
  const [ref, seen] = useInView<HTMLDivElement>();
  const best = ov.summary[0];
  const team = ov.summary.find((s) => isTeam(s.config));
  const solo = team && ov.summary.find((s) => !isTeam(s.config) && s.model === team.model);
  const solved = (c: string) => new Set(ov.runs.filter((r) => r.config === c && r.resolved).map((r) => r.task));
  const findings: { title: string; body: string }[] = [];
  if (best) findings.push({ title: t("results.f1.title"), body: t("results.f1.body", { agent: modelName(best.config), resolved: best.resolved, total: best.total, steps: Math.round(best.avgSteps), hidden: `${num(best.hiddenRate, 1)}%` }) });
  if (team && solo) {
    const a = solved(team.config), b = solved(solo.config);
    const gained = [...a].filter((x) => !b.has(x)), lost = [...b].filter((x) => !a.has(x));
    findings.push({ title: t("results.f2.title"), body: t("results.f2.body", { agent: modelName(team.config), gained: gained.length, gainedList: gained.join(", ") || "–", lost: lost.length, lostList: lost.join(", ") || "–", ratio: num(team.avgSteps / Math.max(1, solo.avgSteps), 1) }) });
  }
  const over = solo ?? ov.summary[ov.summary.length - 1];
  if (over?.selfCheckPrecision != null) findings.push({ title: t("results.f3.title"), body: t("results.f3.body", { agent: modelName(over.config), precision: `${num(over.selfCheckPrecision, 1)}%` }) });

  return (
    <div className="pb-16">
      <PageHead title={t("results.title")} lede={t("results.lede", { bugs: ov.tasks.length, runs: ov.runs.length })} />
      <div ref={ref} className="grid gap-4">
        {ov.summary.map((s) => <AgentCard key={s.config} s={s} ov={ov} seen={seen} onOpen={onOpen} />)}
      </div>
      <div className="mt-5 rounded-3xl border p-5"><Legend /></div>
      <h2 className="mt-14 mb-5 text-2xl font-semibold tracking-tight">{t("results.findings")}</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {findings.map((f) => (
          <Card key={f.title} className="gap-2">
            <CardHeader><CardTitle className="text-base">{f.title}</CardTitle></CardHeader>
            <CardContent className="text-[15px] leading-relaxed text-muted-foreground">{f.body}</CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
