import * as React from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ReplayPlayer } from "@/components/replay-player";
import { OutcomeIcon } from "@/components/outcome";
import { PageHead } from "./page-head";
import { useI18n, type Key } from "@/i18n";
import { loadRun } from "@/lib/api";
import { OUTCOME_STYLE, agentName, taskTitle } from "@/lib/format";
import type { Overview, RunDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

export type Pick = { config: string; task: string };

export function ReplaysPage({ ov, pick, setPick, autoplay }: { ov: Overview; pick: Pick | null; setPick: (p: Pick) => void; autoplay: boolean }) {
  const { t } = useI18n();
  const [detail, setDetail] = React.useState<RunDetail | null>(null);
  const [error, setError] = React.useState("");
  const configs = ov.summary.map((s) => s.config);

  React.useEffect(() => {
    if (!pick) return;
    setDetail(null); setError("");
    loadRun(pick.config, pick.task).then(setDetail, (e) => setError(String(e.message ?? e)));
  }, [pick?.config, pick?.task]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pb-16">
      <PageHead title={t("replays.title")} lede={t("replays.lede")} />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="gap-3 py-4">
          <p className="px-5 text-sm text-muted-foreground">{t("replays.hint")}</p>
          <div className="px-2">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-3">{t("replays.bug")}</TableHead>
                  {configs.map((c) => <TableHead key={c} className="text-center text-xs whitespace-normal">{agentName(c, t)}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {ov.tasks.map((task) => (
                  <TableRow key={task.id} className="hover:bg-transparent">
                    <TableCell className="max-w-52 pl-3">
                      <div className="truncate text-sm font-medium" title={taskTitle(task.id, t, task.title)}>{taskTitle(task.id, t, task.title)}</div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <code className="font-mono">{task.id}</code>
                        <span className={task.difficulty === "hard" ? "text-broke" : ""}>{t(`difficulty.${task.difficulty}` as Key)}</span>
                      </div>
                    </TableCell>
                    {configs.map((c) => {
                      const r = ov.runs.find((x) => x.config === c && x.task === task.id);
                      if (!r) return <TableCell key={c} className="text-center text-xs text-muted-foreground">{t("replays.notGraded")}</TableCell>;
                      const active = pick?.config === c && pick?.task === task.id;
                      return (
                        <TableCell key={c}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button onClick={() => setPick({ config: c, task: task.id })} aria-pressed={active}
                                aria-label={`${agentName(c, t)}, ${task.id}: ${t(`outcome.${r.outcome}` as Key)}, ${t("player.hiddenOf", { passed: r.hiddenPassed, total: r.hiddenTotal })}`}
                                className={cn("flex w-full min-w-16 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium tabular-nums ring-offset-2 ring-offset-background transition",
                                  OUTCOME_STYLE[r.outcome].soft, "hover:ring-2 hover:ring-ring/40", active && "ring-2 ring-foreground")}>
                                <OutcomeIcon outcome={r.outcome} className="size-3.5" />{r.hiddenPassed}/{r.hiddenTotal}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>{t(`outcome.${r.outcome}` as Key)} · {t("player.hiddenOf", { passed: r.hiddenPassed, total: r.hiddenTotal })}</TooltipContent>
                          </Tooltip>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
        <div className="xl:sticky xl:top-24">
          {error ? <p className="text-destructive">{error}</p>
            : detail ? <ReplayPlayer detail={detail} task={ov.tasks.find((x) => x.id === detail.run.task)} autoplay={autoplay} />
            : <Skeleton className="h-[640px] rounded-3xl" />}
        </div>
      </div>
    </div>
  );
}
