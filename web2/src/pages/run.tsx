import * as React from "react";
import { Loader2, LockKeyhole, Play, Radio, ServerOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { OutcomeBadge } from "@/components/outcome";
import { PageHead } from "./page-head";
import { useI18n, type Key } from "@/i18n";
import { useAuth } from "@/auth/auth";
import { startRun } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { isPaidModel, usePlans } from "@/lib/plans";
import { ROLE_STYLE, agentName, describeStep, roleKey, taskTitle } from "@/lib/format";
import type { LiveEvent, Outcome, Overview } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Job { name: string; lines: { role?: string; text: string; error?: boolean }[]; result?: { outcome: Outcome; hidden_tests_passed: number; hidden_tests_total: number } }

export function RunPage({ ov, mode, starting }: { ov: Overview; mode: "live" | "static"; starting: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  const [models, setModels] = React.useState("mock/oracle");
  const [team, setTeam] = React.useState(false);
  const [picked, setPicked] = React.useState<string[]>(["lru_cache_recency", "token_bucket"]);
  const [run, setRun] = React.useState<{ id: string; total: number } | null>(null);
  const [jobs, setJobs] = React.useState<Record<string, Job>>({});
  const [status, setStatus] = React.useState<"idle" | "running" | "finished" | "failed">("idle");
  const [error, setError] = React.useState("");
  const es = React.useRef<EventSource | null>(null);
  React.useEffect(() => () => es.current?.close(), []);
  const plans = usePlans();

  const head = <PageHead title={t("run.title")} lede={t("run.lede")} />;
  const url = "http://127.0.0.1:4280";

  if (mode === "static") return (<div className="pb-16">{head}
    <Alert className="max-w-2xl"><ServerOff /><AlertTitle>{t("run.staticTitle")}</AlertTitle><AlertDescription>{t("run.staticBody", { url })}</AlertDescription></Alert></div>);
  if (!auth.available) return (<div className="pb-16">{head}
    {starting ? (
      <Alert className="max-w-2xl"><Loader2 className="animate-spin" /><AlertTitle>{t("run.startingTitle")}</AlertTitle><AlertDescription>{t("run.startingBody")}</AlertDescription></Alert>
    ) : (
      <Alert className="max-w-2xl"><ServerOff /><AlertTitle>{t("auth.unavailableTitle")}</AlertTitle>
        <AlertDescription><p>{t("run.authDown")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => window.location.reload()}>{t("run.retry")}</Button>
        </AlertDescription></Alert>
    )}</div>);
  if (!auth.user) return (<div className="pb-16">{head}
    <Card className="max-w-xl gap-4">
      <CardHeader>
        <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-muted"><LockKeyhole className="size-5" /></div>
        <CardTitle>{t("run.loginTitle")}</CardTitle>
        <CardDescription className="text-[15px] leading-relaxed">{t("run.loginBody")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button asChild><a href="#/login">{t("auth.signIn")}</a></Button>
        <Button variant="outline" asChild><a href="#/login?register">{t("auth.register")}</a></Button>
      </CardContent>
    </Card></div>);

  const paid = models.split(",").map((m) => m.trim()).filter((m) => m && isPaidModel(m)).length;
  const cost = paid * picked.length * ((plans?.costPerAttempt.solo ?? 1) + (team ? plans?.costPerAttempt.team ?? 3 : 0));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setJobs({});
    try {
      const r = await startRun({ models, strategies: team ? ["solo", "team"] : ["solo"], tasks: picked, workers: 2 });
      setRun(r); setStatus("running");
      toast.success(t("run.started"));
      auth.refresh();
      es.current?.close();
      const source = new EventSource(`api/runs/${r.id}/events`);
      es.current = source;
      source.onmessage = (m) => {
        const ev: LiveEvent = JSON.parse(m.data);
        if (ev.type.startsWith("run_")) {
          auth.refresh();
          setStatus(ev.type === "run_finished" && !ev.error ? "finished" : "failed");
          if (ev.error) setError(ev.error);
          source.close();
          return;
        }
        if (ev.type === "note") return;
        const name = ev.job ?? "run";
        setJobs((js) => {
          const j: Job = js[name] ? { ...js[name], lines: [...js[name].lines] } : { name, lines: [] };
          if (ev.type === "tool") j.lines.push({ role: ev.role, text: describeStep(ev.tool ?? null, JSON.stringify(ev.args ?? {}), t) });
          else if (ev.type === "review") j.lines.push({ role: "reviewer", text: ev.verdict === "approve" ? t("step.approve") : t("step.reject") });
          else if (ev.type === "error") j.lines.push({ text: ev.text ?? "error", error: true });
          else if (ev.type === "done") j.result = ev.row;
          j.lines = j.lines.slice(-7);
          return { ...js, [name]: j };
        });
      };
      source.onerror = () => { if (source.readyState === EventSource.CLOSED) setStatus((s) => (s === "running" ? "failed" : s)); };
    } catch (err) {
      setError(errorText(err, t));
    }
  }

  const done = Object.values(jobs).filter((j) => j.result).length;
  const total = run?.total ?? 0;
  return (
    <div className="pb-16">
      {head}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card>
          <CardContent>
            <form onSubmit={go} className="grid gap-5">
              <p className="text-sm text-muted-foreground">{t("run.as", { name: auth.user.name })}</p>
              <div className="grid gap-2">
                <Label htmlFor="models">{t("run.models")}</Label>
                <Input id="models" value={models} onChange={(e) => setModels(e.target.value)} aria-describedby="models-help" spellCheck={false} />
                <p id="models-help" className="text-xs text-muted-foreground">{t("run.modelsHelp")}</p>
              </div>
              <div className="flex items-center gap-3">
                <Switch id="team" checked={team} onCheckedChange={setTeam} />
                <Label htmlFor="team" className="font-normal">{t("run.team")}</Label>
              </div>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">{t("run.bugs", { n: picked.length })}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {ov.tasks.map((task) => (
                    <button type="button" key={task.id} onClick={() => toggle(task.id)} aria-pressed={picked.includes(task.id)} title={taskTitle(task.id, t, task.title)}
                      className={cn("rounded-full border px-3 py-1 font-mono text-xs transition",
                        picked.includes(task.id) ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
                      {task.id}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="rounded-2xl bg-muted/60 px-4 py-3 text-sm">
                {cost === 0 ? t("fix.costFree") : t("run.cost", { cost, credits: auth.user.credits })}
                {cost > auth.user.credits && <> <a href="#/pricing" className="font-medium underline underline-offset-4">{t("fix.getCredits")}</a></>}
              </div>
              <Button type="submit" size="lg" disabled={status === "running" || !picked.length || !models.trim()}>
                {status === "running" ? <Loader2 className="animate-spin" /> : <Play />}
                {status === "running" ? t("run.running") : t("run.start")}
              </Button>
              {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}</p>}
            </form>
          </CardContent>
        </Card>

        <Card className="gap-4">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Radio className="size-4" /> {t("run.feed")}</CardTitle></CardHeader>
          <CardContent className="grid gap-4" aria-live="polite">
            {!run ? <p className="text-muted-foreground">{t("run.empty")}</p> : (
              <div className="grid gap-2">
                <p className="text-sm font-medium">
                  {status === "running" ? t("run.statusRunning", { done, total }) : status === "finished" ? t("run.statusFinished", { done }) : t("run.statusFailed", { error: error || "?" })}
                </p>
                <Progress value={total ? (100 * done) / total : 0} />
              </div>
            )}
            {Object.values(jobs).map((j) => {
              const [cfg, task] = j.name.split(" | ");
              return (
                <div key={j.name} className="rounded-2xl border p-4 animate-step-in">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">{agentName(cfg ?? j.name, t)} · <code className="font-mono text-xs">{task}</code></span>
                    {j.result && <OutcomeBadge outcome={j.result.outcome} extra={`${j.result.hidden_tests_passed}/${j.result.hidden_tests_total}`} />}
                  </div>
                  <ul className="grid gap-1 text-sm">
                    {j.lines.map((l, i) => (
                      <li key={i} className={cn("flex gap-3", l.error && "text-destructive")}>
                        {l.role && <span className={cn("w-20 shrink-0 text-xs font-semibold", ROLE_STYLE[roleKey(l.role)].text)}>{t(`role.${roleKey(l.role)}` as Key)}</span>}
                        <span>{l.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
