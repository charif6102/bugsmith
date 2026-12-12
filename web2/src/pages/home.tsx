import * as React from "react";
import { ArrowRight, Wand2, Eye, Microscope, Play, Scale, ShieldCheck, Sparkles, Bug, Wrench, FlaskConical, Columns2, LockKeyhole, FolderUp, MessageSquareText, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { ReplayPlayer } from "@/components/replay-player";
import { OutcomeBadge } from "@/components/outcome";
import { useI18n, type Key } from "@/i18n";
import { loadRun } from "@/lib/api";
import { agentName, isTeam, taskTitle } from "@/lib/format";
import type { Overview, RunDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

function SectionHead({ title, lede, id }: { title: string; lede?: string; id?: string }) {
  return (
    <div id={id} className="grid max-w-2xl scroll-mt-24 gap-2">
      <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
      {lede && <p className="text-[17px] leading-relaxed text-muted-foreground">{lede}</p>}
    </div>
  );
}

/** Pick a bug, pick an AI, watch the real attempt. Works on the static copy too. */
function TryIt({ ov, mode }: { ov: Overview; mode: "live" | "static" }) {
  const { t } = useI18n();
  const configs = ov.summary.map((s) => s.config);
  const [task, setTask] = React.useState(ov.tasks.find((x) => x.id === "business_days")?.id ?? ov.tasks[0]?.id);
  const [config, setConfig] = React.useState(configs.find(isTeam) ?? configs[0]);
  const [detail, setDetail] = React.useState<RunDetail | null>(null);
  const [loading, setLoading] = React.useState(false);
  const playerRef = React.useRef<HTMLDivElement>(null);
  const hasRun = (c: string) => ov.runs.some((r) => r.config === c && r.task === task);

  React.useEffect(() => { if (!hasRun(config)) setConfig(configs.find(hasRun) ?? config); setDetail(null); }, [task]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => setDetail(null), [config]);

  async function watch() {
    setLoading(true);
    try {
      setDetail(await loadRun(config, task));
      setTimeout(() => playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="gap-6 p-0 py-6">
      <CardContent className="grid gap-8">
        <div className="grid gap-3">
          <p className="text-sm font-semibold">{t("try.step1")}</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ov.tasks.map((x) => (
              <button key={x.id} onClick={() => setTask(x.id)} aria-pressed={task === x.id}
                className={cn("grid gap-1 rounded-2xl border p-3 text-left transition hover:bg-muted/50",
                  task === x.id ? "border-foreground bg-muted/60 ring-1 ring-foreground" : "border-border")}>
                <span className="text-sm leading-snug font-medium">{taskTitle(x.id, t, x.title)}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <code className="font-mono">{x.id}</code>
                  <span className={x.difficulty === "hard" ? "text-broke" : ""}>{t(`difficulty.${x.difficulty}` as Key)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3">
          <p className="text-sm font-semibold">{t("try.step2")}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {configs.map((c) => {
              const ok = hasRun(c);
              return (
                <button key={c} disabled={!ok} onClick={() => setConfig(c)} aria-pressed={config === c}
                  className={cn("grid gap-1 rounded-2xl border p-4 text-left transition enabled:hover:bg-muted/50 disabled:opacity-45",
                    config === c ? "border-foreground bg-muted/60 ring-1 ring-foreground" : "border-border")}>
                  <span className="font-medium">{agentName(c, t)}</span>
                  <span className="text-xs text-muted-foreground">{ok ? (isTeam(c) ? t("agent.teamDesc") : t("agent.soloDesc")) : t("replays.notGraded")}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <Button size="lg" onClick={watch} disabled={loading || !hasRun(config)} className="h-auto min-h-12 max-w-full shrink px-7 py-2 text-base whitespace-normal">
            <Play /> {t("try.watch", { agent: agentName(config, t) })}
          </Button>
          <p className="text-sm text-muted-foreground">
            {mode === "live" ? <>{t("try.live")} <a href="#/run" className="font-medium text-foreground underline underline-offset-4">{t("nav.run")}</a></> : t("try.liveStatic")}
          </p>
        </div>
      </CardContent>
      {(detail || loading) && (
        <div ref={playerRef} className="scroll-mt-24 px-6">
          {detail ? <ReplayPlayer detail={detail} task={ov.tasks.find((x) => x.id === detail.run.task)} autoplay /> : <Skeleton className="h-[600px] rounded-3xl" />}
        </div>
      )}
    </Card>
  );
}

function ResultsPreview({ ov, onOpen }: { ov: Overview; onOpen: (c: string, t: string) => void }) {
  const { t, num } = useI18n();
  return (
    <Card className="gap-5">
      <CardContent className="grid gap-5">
        {ov.summary.map((s) => {
          const misses = ov.runs.filter((r) => r.config === s.config && !r.resolved);
          return (
            <div key={s.config} className="grid gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{agentName(s.config, t)} <span className="text-sm font-normal text-muted-foreground">· {isTeam(s.config) ? t("agent.teamDesc") : t("agent.soloDesc")}</span></span>
                <span className="text-sm tabular-nums"><span className="text-xl font-semibold">{num(s.rate, 1)}%</span> <span className="text-muted-foreground">{t("results.ofFixed", { resolved: s.resolved, total: s.total })}</span></span>
              </div>
              <Progress value={s.rate} className="h-3" indicatorClassName="bg-pass" />
              {misses.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {misses.map((r) => (
                    <button key={r.task} onClick={() => onOpen(r.config, r.task)} className="rounded-full transition hover:opacity-80" title={taskTitle(r.task, t)}>
                      <OutcomeBadge outcome={r.outcome} extra={r.task} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <Button variant="outline" className="w-fit" asChild><a href="#/results">{t("preview.more")} <ArrowRight /></a></Button>
      </CardContent>
    </Card>
  );
}

export function HomePage({ ov, onOpen, mode }: { ov: Overview; onOpen: (c: string, t: string) => void; mode: "live" | "static" }) {
  const { t } = useI18n();
  const solves = [
    { icon: Scale, title: t("solve.1.title"), body: t("solve.1.body") },
    { icon: Eye, title: t("solve.2.title"), body: t("solve.2.body") },
    { icon: ShieldCheck, title: t("solve.3.title"), body: t("solve.3.body") },
  ];
  const trust = [
    { icon: ShieldCheck, label: t("home.trust1") },
    { icon: Columns2, label: t("home.trust2") },
    { icon: LockKeyhole, label: t("home.trust3") },
  ];
  const flow = [
    { icon: FolderUp, title: t("home.flow1.title"), body: t("home.flow1.body") },
    { icon: MessageSquareText, title: t("home.flow2.title"), body: t("home.flow2.body") },
    { icon: Download, title: t("home.flow3.title"), body: t("home.flow3.body") },
  ];
  const steps = [
    { icon: Bug, title: t("home.step1.title"), body: t("home.step1.body") },
    { icon: Wrench, title: t("home.step2.title"), body: t("home.step2.body") },
    { icon: FlaskConical, title: t("home.step3.title"), body: t("home.step3.body") },
  ];
  return (
    <div className="grid gap-20 py-12 sm:py-16 [&>*]:min-w-0">
      <section className="grid max-w-3xl gap-6">
        <Badge variant="secondary" className="gap-1.5 px-3 py-1"><Sparkles /> {t("home.badge")}</Badge>
        <h1 className="text-[2.15rem] leading-[1.05] font-semibold tracking-tight text-balance hyphens-auto break-words sm:text-6xl">{t("home.title")}</h1>
        <p className="max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{t("home.lede")}</p>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" className="h-12 px-7 text-base" asChild><a href="#/fix"><Wand2 /> {t("home.ctaTry")}</a></Button>
          <Button size="lg" variant="outline" className="h-12 px-7 text-base" asChild><a href="#/results">{t("home.ctaResults")} <ArrowRight /></a></Button>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {trust.map(({ icon: Icon, label }) => <li key={label} className="flex items-center gap-2"><Icon className="size-4 text-pass" /> {label}</li>)}
        </ul>
        <p className="text-sm text-muted-foreground">{t("home.priceNote")} <a href="#/pricing" className="font-medium text-foreground underline underline-offset-4">{t("nav.pricing")}</a></p>
      </section>

      <section className="grid gap-6">
        <SectionHead title={t("home.flowTitle")} lede={t("home.flowLede")} />
        <ol className="grid gap-4 md:grid-cols-3">
          {flow.map(({ icon: Icon, title, body }, i) => (
            <li key={title}>
              <Card className="h-full gap-3">
                <CardHeader>
                  <div className="mb-2 flex items-center gap-3">
                    <span className="flex size-8 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">{i + 1}</span>
                    <Icon className="size-5 text-muted-foreground" />
                  </div>
                  <CardTitle>{title}</CardTitle>
                </CardHeader>
                <CardContent><CardDescription className="text-[15px] leading-relaxed">{body}</CardDescription></CardContent>
              </Card>
            </li>
          ))}
        </ol>
        <div><Button asChild><a href="#/fix"><Wand2 /> {t("home.ctaTry")}</a></Button></div>
      </section>

      <section className="grid gap-6">
        <SectionHead title={t("solve.title")} lede={t("solve.lede")} />
        <div className="grid gap-4 md:grid-cols-3">
          {solves.map(({ icon: Icon, title, body }) => (
            <Card key={title} className="gap-3">
              <CardHeader>
                <span className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Icon className="size-5" /></span>
                <CardTitle>{title}</CardTitle>
              </CardHeader>
              <CardContent><CardDescription className="text-[15px] leading-relaxed">{body}</CardDescription></CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="grid gap-6">
        <SectionHead id="try" title={t("try.title")} lede={t("try.lede")} />
        <TryIt ov={ov} mode={mode} />
      </section>

      <section className="grid gap-6">
        <SectionHead title={t("preview.title")} lede={t("preview.lede", { runs: ov.runs.length, bugs: ov.tasks.length })} />
        <ResultsPreview ov={ov} onOpen={onOpen} />
      </section>

      <section className="grid gap-6">
        <SectionHead title={t("home.stepsTitle")} lede={t("home.stepsLede")} />
        <ol className="grid gap-4 md:grid-cols-3">
          {steps.map(({ icon: Icon, title, body }, i) => (
            <li key={title}>
              <Card className="h-full gap-3">
                <CardHeader>
                  <div className="mb-2 flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-2xl bg-muted"><Icon className="size-5" /></span>
                    <span className="text-sm font-medium text-muted-foreground">{i + 1} / 3</span>
                  </div>
                  <CardTitle>{title}</CardTitle>
                </CardHeader>
                <CardContent><CardDescription className="text-[15px] leading-relaxed">{body}</CardDescription></CardContent>
              </Card>
            </li>
          ))}
        </ol>
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Microscope className="size-4" /> <a href="#/about" className="underline underline-offset-4">{t("nav.about")}</a></p>
      </section>
    </div>
  );
}
