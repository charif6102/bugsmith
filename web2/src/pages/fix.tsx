import * as React from "react";
import { Check, FileCode2, FolderOpen, Loader2, LockKeyhole, RotateCcw, ServerOff, Sparkles, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Diff } from "@/components/diff";
import { PageHead } from "./page-head";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { applyFix, getFix, listFixes, startFix } from "@/lib/api";
import { errorCode, errorText } from "@/lib/errors";
import { ROLE_STYLE, describeStep, roleKey } from "@/lib/format";
import { isPaidModel, usePlans } from "@/lib/plans";
import type { FixJob, LiveEvent } from "@/lib/types";
import { cn } from "@/lib/utils";

const MODELS = [
  { id: "nim:auto", label: "fix.model.nvidia" },
  { id: "ollama/qwen2.5-coder:7b", label: "fix.model.ollama" },
  { id: "mock/oracle", label: "fix.model.test" },
] as const;

function Gate({ mode, starting }: { mode: "live" | "static"; starting: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  if (mode === "static") return <Alert className="max-w-2xl"><ServerOff /><AlertTitle>{t("fix.staticTitle")}</AlertTitle><AlertDescription>{t("fix.staticBody")}</AlertDescription></Alert>;
  if (!auth.available) return starting
    ? <Alert className="max-w-2xl"><Loader2 className="animate-spin" /><AlertTitle>{t("run.startingTitle")}</AlertTitle><AlertDescription>{t("run.startingBody")}</AlertDescription></Alert>
    : <Alert className="max-w-2xl"><ServerOff /><AlertTitle>{t("auth.unavailableTitle")}</AlertTitle><AlertDescription>{t("run.authDown")}</AlertDescription></Alert>;
  return (
    <Card className="max-w-xl gap-4">
      <CardHeader>
        <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-muted"><LockKeyhole className="size-5" /></div>
        <CardTitle>{t("fix.loginTitle")}</CardTitle>
        <CardDescription className="text-[15px] leading-relaxed">{t("fix.loginBody")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button asChild><a href="#/login">{t("auth.signIn")}</a></Button>
        <Button variant="outline" asChild><a href="#/login?register">{t("auth.register")}</a></Button>
      </CardContent>
    </Card>
  );
}

export function FixPage({ mode, starting }: { mode: "live" | "static"; starting: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  const plans = usePlans();
  const [repo, setRepo] = React.useState("");
  const [issue, setIssue] = React.useState("");
  const [model, setModel] = React.useState<string>("nim:auto");
  const [team, setTeam] = React.useState(false);
  const [roots, setRoots] = React.useState<string[]>([]);
  const [history, setHistory] = React.useState<FixJob[]>([]);
  const [job, setJob] = React.useState<FixJob | null>(null);
  const [lines, setLines] = React.useState<{ role?: string; text: string }[]>([]);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const es = React.useRef<EventSource | null>(null);
  React.useEffect(() => () => es.current?.close(), []);

  const user = auth.user;
  const refreshList = React.useCallback(() => listFixes().then((r) => { setRoots(r.roots); setHistory(r.fixes); }, () => {}), []);
  React.useEffect(() => { if (user) refreshList(); }, [user, refreshList]);

  const plan = plans?.plans.find((p) => p.code === user?.plan);
  const teamAllowed = !!plan?.teamAllowed;
  const cost = isPaidModel(model) ? (plans?.costPerAttempt[team ? "team" : "solo"] ?? (team ? 3 : 1)) : 0;
  const head = <PageHead title={t("fix.title")} lede={t("fix.lede")} />;
  if (mode === "static" || !auth.available || !user) return <div className="pb-16">{head}<Gate mode={mode} starting={starting} /></div>;

  function follow(id: string) {
    es.current?.close();
    setLines([]);
    const source = new EventSource(`api/fix/${id}/events`);
    es.current = source;
    source.onmessage = (m) => {
      const ev: LiveEvent & { result?: FixJob["result"] } = JSON.parse(m.data);
      if (ev.type === "run_finished" || ev.type === "run_failed") {
        source.close();
        getFix(id).then(setJob);
        refreshList();
        auth.refresh();
        if (ev.type === "run_failed") setError(t("fix.failed", { error: ev.error || "?" }));
        return;
      }
      if (ev.type === "tool") setLines((ls) => [...ls, { role: ev.role, text: describeStep(ev.tool ?? null, JSON.stringify(ev.args ?? {}), t) }].slice(-14));
      else if (ev.type === "review") setLines((ls) => [...ls, { role: "reviewer", text: ev.verdict === "approve" ? t("step.approve") : t("step.reject") }].slice(-14));
    };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setConflict(false);
    if (!repo.trim()) return setError(t("err.folder_invalid"));
    if (issue.trim().length < 10) return setError(t("err.issue_required"));
    setBusy(true);
    try {
      const r = await startFix({ repo: repo.trim(), issue: issue.trim(), model, strategy: team ? "team" : "solo" });
      toast.success(t("fix.started", { files: r.project.files }));
      setJob({ id: r.id, status: "running", repo: r.project.path, issue, model, strategy: team ? "team" : "solo", startedAt: Date.now(), result: null, applied: false, charged: r.cost });
      auth.refresh();
      follow(r.id);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function apply(revert: boolean) {
    if (!job) return;
    setBusy(true); setConflict(false); setError("");
    try {
      const r = await applyFix(job.id, revert);
      setJob({ ...job, applied: r.applied });
      toast.success(revert ? t("fix.undone") : t("fix.applied", { n: r.files.length }));
    } catch (err) {
      if (errorCode(err) === "changed_since") setConflict(true);
      else setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  const result = job?.result;
  return (
    <div className="pb-16">
      {head}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card>
          <CardContent>
            <form onSubmit={submit} className="grid gap-5">
              <div className="grid gap-2">
                <Label htmlFor="fix-repo"><FolderOpen className="size-4" /> {t("fix.folder")}</Label>
                <Input id="fix-repo" value={repo} onChange={(e) => setRepo(e.target.value)} spellCheck={false} className="font-mono text-sm"
                  placeholder={roots[0] ? `${roots[0]}${roots[0].includes("\\") ? "\\" : "/"}my-project` : "/home/you/my-project"} aria-describedby="fix-repo-help" />
                <p id="fix-repo-help" className="text-xs text-muted-foreground">{t("fix.folderHelp", { roots: roots.join(", ") || "~" })}</p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fix-issue">{t("fix.issue")}</Label>
                <Textarea id="fix-issue" value={issue} onChange={(e) => setIssue(e.target.value)} maxLength={8000} rows={6} placeholder={t("fix.issuePlaceholder")} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fix-model">{t("fix.model")}</Label>
                <Select value={model} onValueChange={setModel}>
                  <SelectTrigger id="fix-model" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{MODELS.map((m) => <SelectItem key={m.id} value={m.id}>{t(m.label as Key)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-3">
                <Switch id="fix-team" checked={team} onCheckedChange={setTeam} disabled={!teamAllowed} />
                <Label htmlFor="fix-team" className="font-normal">{t("fix.team")}</Label>
                {!teamAllowed && <Badge variant="secondary" asChild><a href="#/pricing">{t("fix.teamPlan")}</a></Badge>}
              </div>
              <div className="rounded-2xl bg-muted/60 px-4 py-3 text-sm">
                {cost === 0 ? t("fix.costFree") : t("fix.cost", { cost, credits: user.credits })}
                {cost > user.credits && <> <a href="#/pricing" className="font-medium underline underline-offset-4">{t("fix.getCredits")}</a></>}
              </div>
              <Button type="submit" size="lg" disabled={busy || job?.status === "running"}>
                {job?.status === "running" ? <Loader2 className="animate-spin" /> : <Wand2 />}
                {job?.status === "running" ? t("fix.working") : t("fix.submit")}
              </Button>
              {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}{errorTextNeedsPlans(error, t) && <> <a href="#/pricing" className="underline">{t("nav.pricing")}</a></>}</p>}
              <p className="flex gap-2 text-xs text-muted-foreground"><Sparkles className="mt-0.5 size-3.5 shrink-0" /> {t("fix.safety")}</p>
            </form>
          </CardContent>
        </Card>

        <div className="grid gap-6">
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                {job?.status === "running" ? <Loader2 className="size-4 animate-spin" /> : <FileCode2 className="size-4" />}
                {job ? (job.status === "running" ? t("fix.liveTitle") : t("fix.resultTitle")) : t("fix.emptyTitle")}
              </CardTitle>
              {job && <CardDescription className="font-mono text-xs break-all">{job.repo}</CardDescription>}
            </CardHeader>
            <CardContent className="grid gap-4" aria-live="polite">
              {!job && <p className="text-muted-foreground">{t("fix.empty")}</p>}
              {job?.status === "running" && (
                <ul className="grid gap-1.5 text-sm">
                  {lines.length === 0 && <li className="text-muted-foreground">{t("player.waiting")}</li>}
                  {lines.map((l, i) => (
                    <li key={i} className="flex animate-step-in gap-3">
                      <span className={cn("w-24 shrink-0 text-xs font-semibold", ROLE_STYLE[roleKey(l.role ?? "solo")].text)}>{t(`role.${roleKey(l.role ?? "solo")}` as Key)}</span>
                      <span>{l.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              {job && job.status !== "running" && !result && <p className="text-destructive">{t("fix.noResult")}</p>}
              {result && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {result.accepted
                      ? <Badge className="bg-pass text-white"><Check /> {t("fix.testsPass")}</Badge>
                      : <Badge variant="secondary">{t("fix.notSure")}</Badge>}
                    <span className="text-sm text-muted-foreground">{t("fix.meta", { steps: result.steps, files: result.files.length })}</span>
                  </div>
                  {result.summary && <p className="text-[15px] leading-relaxed">{result.summary}</p>}
                  {result.files.length === 0 ? <p className="text-muted-foreground">{t("fix.noChanges")}</p> : (
                    <>
                      <div className="flex flex-wrap gap-1.5">{result.files.map((f) => <code key={f} className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs">{f}</code>)}</div>
                      {result.patch && <Diff patch={result.patch} />}
                      {conflict && <Alert variant="destructive"><RotateCcw /><AlertTitle>{t("fix.conflictTitle")}</AlertTitle><AlertDescription>{t("err.changed_since")}</AlertDescription></Alert>}
                      <div className="flex flex-wrap items-center gap-2">
                        {job.applied ? (
                          <>
                            <Badge className="bg-pass text-white"><Check /> {t("fix.appliedBadge")}</Badge>
                            <Button variant="outline" disabled={busy} onClick={() => apply(true)}><RotateCcw /> {t("fix.undo")}</Button>
                          </>
                        ) : (
                          <>
                            <Button disabled={busy} onClick={() => apply(false)}><Check /> {t("fix.apply")}</Button>
                            <p className="text-xs text-muted-foreground">{t("fix.applyHelp")}</p>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {history.length > 0 && (
            <Card className="gap-3">
              <CardHeader><CardTitle className="text-base">{t("fix.history")}</CardTitle></CardHeader>
              <CardContent>
                <ul className="grid gap-1">
                  {history.map((h) => (
                    <li key={h.id}>
                      <button onClick={() => { setJob(h); setConflict(false); if (h.status === "running") follow(h.id); }}
                        className={cn("grid w-full gap-0.5 rounded-2xl px-3 py-2 text-left transition hover:bg-muted/60", job?.id === h.id && "bg-muted")}>
                        <span className="truncate text-sm font-medium">{h.issue.split("\n")[0]}</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {h.status === "running" ? t("fix.working") : h.applied ? t("fix.appliedBadge") : h.result?.files.length ? t("fix.ready") : t("fix.noChanges")} · {h.repo}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** Shows a link to the plans next to credit or plan errors. */
function errorTextNeedsPlans(message: string, t: (k: Key) => string) {
  return [t("err.insufficient_credits"), t("err.plan_required"), t("err.too_many_bugs")].includes(message);
}
