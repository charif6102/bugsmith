import * as React from "react";
import { ChevronsRight, FileText, Pause, Play, RotateCcw, StepForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Diff } from "@/components/diff";
import { OutcomeBadge } from "@/components/outcome";
import { useI18n, type Key } from "@/i18n";
import { useReducedMotion } from "@/lib/hooks";
import { ROLE_STYLE, agentName, describeStep, duration, roleKey, stepDetail, taskTitle } from "@/lib/format";
import type { RunDetail, Step, Task } from "@/lib/types";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 2, 4];

function Clamp({ text, lines = 6, tone }: { text: string; lines?: number; tone?: "edit" | "output" }) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  if (!text.trim()) return null;
  const long = text.split("\n").length > lines || text.length > 500;
  return (
    <div className="mt-2">
      <pre
        className={cn("overflow-hidden rounded-xl px-3 py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap",
          tone === "edit" ? "bg-planner/8" : "bg-muted", tone === "output" && "text-muted-foreground")}
        style={open ? undefined : { maxHeight: `${lines * 1.6}em` }}>{text}</pre>
      {long && (
        <button className="mt-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => setOpen(!open)}>
          {open ? t("player.showLess") : t("player.showAll")}
        </button>
      )}
    </div>
  );
}

function StepRow({ s, fresh }: { s: Step; fresh: boolean }) {
  const { t } = useI18n();
  const role = roleKey(s.role);
  const detail = stepDetail(s.tool, s.args);
  const quiet = s.tool === "submit_plan" || s.tool === "submit_review" || s.tool === "finish";
  const tests = s.tool === "run_tests" ? (/ALL TESTS PASSED/.test(s.output) ? "pass" : "fail") : null;
  return (
    <li className={cn("border-l-2 py-2.5 pl-4", ROLE_STYLE[role].border, fresh && "animate-step-in")}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={cn("min-w-20 text-xs font-semibold", ROLE_STYLE[role].text)}>{t(`role.${role}` as Key)}</span>
        <span className="font-medium">{describeStep(s.tool, s.args, t)}</span>
        {tests && <OutcomeBadge outcome={tests === "pass" ? "resolved" : "partial_fix"} className="!py-0" />}
      </div>
      {s.thought && <p className="mt-1 max-w-prose text-sm text-muted-foreground italic">{s.thought}</p>}
      {detail && <Clamp text={detail} tone={s.tool === "replace_in_file" ? "edit" : undefined} />}
      {!quiet && s.output && (s.tool !== "run_tests" || tests === "fail") && <Clamp text={s.output} lines={4} tone="output" />}
    </li>
  );
}

function Verdict({ detail, animate }: { detail: RunDetail; animate: boolean }) {
  const { t } = useI18n();
  const { run } = detail;
  const [patch, setPatch] = React.useState(false);
  const vars = { passed: run.hiddenPassed, total: run.hiddenTotal };
  const headline = run.resolved ? t("player.verdictFixed", vars)
    : run.outcome === "broke_existing_tests" ? t("player.verdictBroke", vars) : t("player.verdictPartial", vars);
  return (
    <div className={cn("my-3 grid gap-3 rounded-2xl border p-5", run.resolved ? "border-pass/40 bg-pass/8" : "border-partial/50 bg-partial/10")}>
      <p className="text-sm text-muted-foreground">{t("player.gradedBy")}</p>
      <div className="flex flex-wrap gap-1.5" aria-label={t("player.hiddenOf", vars)} role="img">
        {Array.from({ length: run.hiddenTotal }, (_, i) => (
          <span key={i} className={cn("size-7 rounded-lg", i < run.hiddenPassed ? "bg-pass" : "border-2 border-partial bg-transparent", animate && "animate-pop")}
            style={animate ? { animationDelay: `${100 + i * 90}ms` } : undefined} />
        ))}
      </div>
      <p className="text-xl font-semibold tracking-tight">{headline}</p>
      <p className="text-sm text-muted-foreground">
        {t("player.meta", { steps: run.steps, time: duration(run.seconds) })} {run.selfAccepted && !run.resolved && t("player.believed")}
      </p>
      {run.patch && (
        <div className="grid gap-2">
          <Button variant="outline" size="sm" className="w-fit" onClick={() => setPatch(!patch)} aria-expanded={patch}>
            <FileText /> {patch ? t("player.patchHide") : t("player.patchShow")}
          </Button>
          {patch && <Diff patch={run.patch} />}
        </div>
      )}
    </div>
  );
}

export function ReplayPlayer({ detail, task, autoplay = true, className }: { detail: RunDetail; task?: Task; autoplay?: boolean; className?: string }) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const steps = detail.steps;
  const [shown, setShown] = React.useState(reduced ? steps.length : 0);
  const [playing, setPlaying] = React.useState(autoplay && !reduced);
  const [speed, setSpeed] = React.useState(1);
  const [issue, setIssue] = React.useState(false);
  const listRef = React.useRef<HTMLOListElement>(null);
  const prev = React.useRef(0);
  const done = shown >= steps.length;

  React.useEffect(() => { setShown(reduced ? steps.length : 0); setPlaying(autoplay && !reduced); }, [detail]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!playing) return;
    if (done) { setPlaying(false); return; }
    const s = steps[shown];
    const delay = (1100 + Math.min(900, (s?.output?.length ?? 0) / 3)) / speed;
    const id = setTimeout(() => setShown((n) => n + 1), shown === 0 ? 500 : delay);
    return () => clearTimeout(id);
  }, [playing, shown, speed, done, steps]);

  React.useEffect(() => {
    const el = listRef.current;
    if (el && shown > 0) el.scrollTo({ top: el.scrollHeight, behavior: reduced || shown - prev.current > 1 ? "auto" : "smooth" });
    prev.current = shown;
  }, [shown, reduced]);

  const roles = React.useMemo(() => [...new Set(steps.map((s) => roleKey(s.role)))], [steps]);
  const current = steps[Math.max(0, shown - 1)];
  const attempts = new Set(steps.map((s) => s.attempt)).size;

  return (
    <Card className={cn("gap-0 overflow-hidden py-0", className)} aria-label={`${agentName(detail.run.config, t)} · ${detail.run.task}`}>
      <div className="flex flex-wrap items-start justify-between gap-4 p-5 pb-3">
        <div className="min-w-0 space-y-1">
          <h3 className="text-lg leading-snug font-semibold">{taskTitle(detail.run.task, t, task?.title)}</h3>
          <p className="text-sm text-muted-foreground">
            <code className="font-mono text-xs">{detail.run.task}</code> · {t("player.by", { agent: agentName(detail.run.config, t) })}
            {attempts > 1 && ` · ${t("player.attempts", { n: attempts })}`}
          </p>
        </div>
        <ul className="flex flex-wrap gap-1.5" aria-label={t("player.agents")}>
          {roles.map((r) => (
            <Tooltip key={r}>
              <TooltipTrigger asChild>
                <li className={cn("flex cursor-default items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                  current?.role && roleKey(current.role) === r && !done && shown > 0 ? cn(ROLE_STYLE[r].border, "bg-muted font-medium text-foreground") : "text-muted-foreground")}>
                  <span className={cn("size-2 rounded-full", ROLE_STYLE[r].bg)} />{t(`role.${r}` as Key)}
                </li>
              </TooltipTrigger>
              <TooltipContent>{t(`roleDoes.${r}` as Key)}</TooltipContent>
            </Tooltip>
          ))}
        </ul>
      </div>

      {task && (
        <div className="px-5 pb-3">
          <button className="text-sm font-medium underline underline-offset-4 hover:text-muted-foreground" onClick={() => setIssue(!issue)} aria-expanded={issue}>
            {issue ? t("player.hideIssue") : t("player.readIssue")}
          </button>
          {issue && (
            <div className="mt-2 rounded-2xl bg-muted p-4">
              <p className="mb-2 text-xs text-muted-foreground">{t("player.issueNote")}</p>
              <pre className="max-h-64 overflow-auto font-sans text-sm whitespace-pre-wrap">{task.issue}</pre>
            </div>
          )}
        </div>
      )}

      <ol ref={listRef} aria-live="polite" className="h-[440px] overflow-y-auto border-t px-5 py-2">
        {steps.slice(0, shown).map((s, i) => (
          <React.Fragment key={i}>
            {i > 0 && s.attempt !== steps[i - 1].attempt && (
              <li className="py-3 text-sm font-medium text-coach">{t("player.attemptBreak", { n: s.attempt })}</li>
            )}
            <StepRow s={s} fresh={i === shown - 1 && playing} />
          </React.Fragment>
        ))}
        {shown === 0 && <li className="py-6 text-muted-foreground">{t("player.waiting")}</li>}
        {done && <li><Verdict detail={detail} animate={!reduced} /></li>}
      </ol>

      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3">
        <Button size="sm" onClick={() => (done ? (setShown(0), setPlaying(true)) : setPlaying(!playing))} className="min-w-24">
          {done ? <RotateCcw /> : playing ? <Pause /> : <Play />}
          {done ? t("player.replay") : playing ? t("player.pause") : t("player.play")}
        </Button>
        <Button size="sm" variant="outline" disabled={done} onClick={() => { setPlaying(false); setShown((n) => Math.min(steps.length, n + 1)); }}>
          <StepForward /> <span className="hidden sm:inline">{t("player.next")}</span>
        </Button>
        <Button size="sm" variant="outline" disabled={done} onClick={() => { setPlaying(false); setShown(steps.length); }}>
          <ChevronsRight /> <span className="hidden sm:inline">{t("player.skip")}</span>
        </Button>
        <div role="slider" tabIndex={0} aria-label={t("player.position")} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={shown}
          aria-valuetext={t("player.step", { n: shown, total: steps.length })}
          className="h-2 min-w-24 flex-1 cursor-pointer overflow-hidden rounded-full bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") setShown((n) => Math.min(steps.length, n + 1));
            if (e.key === "ArrowLeft") setShown((n) => Math.max(0, n - 1));
          }}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPlaying(false); setShown(Math.round(((e.clientX - r.left) / r.width) * steps.length)); }}>
          <span className="block h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(100 * shown) / Math.max(1, steps.length)}%` }} />
        </div>
        <span className="min-w-12 text-right text-xs text-muted-foreground tabular-nums">{shown}/{steps.length}</span>
        <Badge asChild variant="outline" className="cursor-pointer">
          <button onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} aria-label={t("player.speed", { n: speed })}>{speed}×</button>
        </Badge>
      </div>
    </Card>
  );
}
