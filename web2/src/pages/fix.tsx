import * as React from "react";
import { ArrowLeft, Check, ClipboardPaste, Download, FileCode2, FolderUp, Info, Loader2, LockKeyhole, ServerOff, ShieldCheck, Upload, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CodeCompare } from "@/components/code-compare";
import { PageHead } from "./page-head";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { getFix, getFixFiles, listFixes, startFix } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { ROLE_STYLE, describeStep, roleKey } from "@/lib/format";
import { isPaidModel, usePlans } from "@/lib/plans";
import { DEFAULT_LIMITS, EXAMPLE_CODE, formatSize, fromDrop, fromInput, readPicked, type CodeFile, type Limits } from "@/lib/read-files";
import type { FixFile, FixJob, LiveEvent } from "@/lib/types";
import { download, makeZip } from "@/lib/zip";
import { cn } from "@/lib/utils";

const MODELS = [
  { id: "nim:auto", label: "fix.model.nvidia" },
  { id: "ollama/qwen2.5-coder:7b", label: "fix.model.ollama" },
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

/** A numbered step of the form: the order really matters here (code, then problem, then start). */
function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-b pb-7 last:border-b-0 last:pb-0 sm:grid-cols-[2.25rem_minmax(0,1fr)]">
      <span className="flex size-8 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">{n}</span>
      <div className="grid gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

function UploadBox({ limits, onFiles }: { limits: Limits; onFiles: (name: string, files: CodeFile[], skipped: number) => void }) {
  const { t } = useI18n();
  const [over, setOver] = React.useState(false);
  const [reading, setReading] = React.useState(false);
  const filesRef = React.useRef<HTMLInputElement>(null);
  const folderRef = React.useRef<HTMLInputElement>(null);

  async function take(source: Promise<{ name: string; picked: { file: File; path: string }[] }>) {
    setReading(true);
    try {
      const { name, picked } = await source;
      const { files, skipped } = await readPicked(picked, limits);
      onFiles(name, files, skipped);
    } finally {
      setReading(false);
    }
  }
  const fromList = (list: FileList | null) => { if (list?.length) take(Promise.resolve(fromInput(list))); };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(fromDrop(e.dataTransfer.items)); }}
      className={cn("grid justify-items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-9 text-center transition-colors",
        over ? "border-foreground bg-muted" : "border-border bg-muted/30")}>
      {reading ? <Loader2 className="size-7 animate-spin text-muted-foreground" /> : <Upload className="size-7 text-muted-foreground" />}
      <p className="font-medium">{reading ? t("fix.reading") : t("fix.drop")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="outline" disabled={reading} onClick={() => filesRef.current?.click()}><FileCode2 /> {t("fix.chooseFiles")}</Button>
        <Button type="button" variant="outline" disabled={reading} onClick={() => folderRef.current?.click()}><FolderUp /> {t("fix.chooseFolder")}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("fix.dropLimits", { files: limits.files, mb: Math.round(limits.bytes / 1024 / 1024) })}</p>
      <input ref={filesRef} type="file" multiple hidden accept=".py,.pyi,.txt,.md,.toml,.cfg,.ini,.json,.yaml,.yml,.csv"
        onChange={(e) => { fromList(e.target.files); e.target.value = ""; }} />
      <input ref={folderRef} type="file" multiple hidden {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => { fromList(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

function FileSummary({ name, files, skipped, onClear }: { name: string; files: CodeFile[]; skipped: number; onClear: () => void }) {
  const { t } = useI18n();
  const size = files.reduce((s, f) => s + new Blob([f.content]).size, 0);
  return (
    <div className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-muted"><FolderUp className="size-5" /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{name}</p>
          <p className="text-sm text-muted-foreground">{t("fix.loaded", { files: files.length, size: formatSize(size) })}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClear}><X /> {t("fix.remove")}</Button>
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {files.slice(0, 8).map((f) => <li key={f.path} className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs">{f.path}</li>)}
        {files.length > 8 && <li className="px-1 py-0.5 text-xs text-muted-foreground">{t("fix.more", { n: files.length - 8 })}</li>}
      </ul>
      {skipped > 0 && <p className="text-xs text-muted-foreground">{t("fix.skipped", { n: skipped })}</p>}
    </div>
  );
}

function Result({ job, files, lines, onBack }: { job: FixJob; files: FixFile[] | null; lines: { role?: string; text: string }[]; onBack: () => void }) {
  const { t } = useI18n();
  const result = job.result;
  const fixed = (files ?? []).filter((f) => f.after != null);

  function downloadAll() {
    if (fixed.length === 1) download(fixed[0].path.split("/").pop()!, new Blob([fixed[0].after!], { type: "text/plain" }));
    else download(`${job.name}-fixed.zip`, makeZip(fixed.map((f) => ({ path: f.path, content: f.after! }))));
  }

  return (
    <div className="grid gap-6">
      <div><Button variant="ghost" onClick={onBack} className="-ml-3"><ArrowLeft /> {t("fix.back")}</Button></div>

      {job.status === "running" && (
        <Card className="gap-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> {t("fix.liveTitle", { name: job.name })}</CardTitle>
            <CardDescription>{t("fix.liveHint")}</CardDescription>
          </CardHeader>
          <CardContent aria-live="polite">
            <ul className="grid gap-1.5 text-sm">
              {lines.length === 0 && <li className="text-muted-foreground">{t("player.waiting")}</li>}
              {lines.map((l, i) => (
                <li key={i} className="flex animate-step-in gap-3">
                  <span className={cn("w-24 shrink-0 text-xs font-semibold", ROLE_STYLE[roleKey(l.role ?? "solo")].text)}>{t(`role.${roleKey(l.role ?? "solo")}` as Key)}</span>
                  <span>{l.text}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {job.status !== "running" && !result && <Alert variant="destructive"><Info /><AlertTitle>{t("fix.status.failed")}</AlertTitle><AlertDescription>{t("fix.noResult")}</AlertDescription></Alert>}

      {result && (
        <>
          <div className="grid gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">{t("fix.doneTitle")}</h2>
            <div className="flex flex-wrap items-center gap-2">
              {result.accepted
                ? <Badge className="bg-pass text-white"><ShieldCheck /> {t("fix.testsPass")}</Badge>
                : <Badge variant="secondary"><Info /> {t("fix.notSure")}</Badge>}
              {result.files.length > 0 && <span className="text-sm text-muted-foreground">{t("fix.meta", { steps: result.steps, files: result.files.length })}</span>}
            </div>
            {!result.accepted && result.files.length > 0 && <p className="text-sm text-muted-foreground">{t("fix.notSureHint")}</p>}
            {result.summary && <p className="max-w-3xl text-[15px] leading-relaxed">{result.summary}</p>}
          </div>

          {result.files.length === 0 ? <p className="text-muted-foreground">{t("fix.noChanges")}</p> : files == null ? (
            <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t("fix.filesLoading")}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-4 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-wrong/40" /><span className="size-3 rounded-sm bg-pass/45" /></span>
                  {t("fix.legend")}
                </p>
                {fixed.length > 0 && <Button onClick={downloadAll}><Download /> {fixed.length === 1 ? t("fix.downloadOne") : t("fix.downloadAll")}</Button>}
              </div>
              {files.map((f) => <CodeCompare key={f.path} {...f} />)}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function FixPage({ mode, starting }: { mode: "live" | "static"; starting: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  const plans = usePlans();
  const [source, setSource] = React.useState<"upload" | "paste">("upload");
  const [upload, setUpload] = React.useState<{ name: string; files: CodeFile[]; skipped: number } | null>(null);
  const [fileName, setFileName] = React.useState("main.py");
  const [code, setCode] = React.useState("");
  const [issue, setIssue] = React.useState("");
  const [model, setModel] = React.useState<string>("nim:auto");
  const [team, setTeam] = React.useState(false);
  const [limits, setLimits] = React.useState<Limits>(DEFAULT_LIMITS);
  const [history, setHistory] = React.useState<FixJob[]>([]);
  const [job, setJob] = React.useState<FixJob | null>(null);
  const [files, setFiles] = React.useState<FixFile[] | null>(null);
  const [lines, setLines] = React.useState<{ role?: string; text: string }[]>([]);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const es = React.useRef<EventSource | null>(null);
  React.useEffect(() => () => es.current?.close(), []);

  const user = auth.user;
  const refreshList = React.useCallback(() => listFixes().then((r) => { setLimits(r.limits); setHistory(r.fixes); }, () => {}), []);
  React.useEffect(() => { if (user) refreshList(); }, [user, refreshList]);

  const plan = plans?.plans.find((p) => p.code === user?.plan);
  const teamAllowed = !!plan?.teamAllowed;
  const cost = isPaidModel(model) ? (plans?.costPerAttempt[team ? "team" : "solo"] ?? (team ? 3 : 1)) : 0;
  const head = <PageHead title={t("fix.title")} lede={t("fix.lede")} />;
  if (mode === "static" || !auth.available || !user) return <div className="pb-16">{head}<Gate mode={mode} starting={starting} /></div>;

  function open(j: FixJob) {
    setJob(j); setFiles(null); setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (j.status === "running") follow(j.id);
    else if (j.result?.files.length) getFixFiles(j.id).then((r) => setFiles(r.files), () => setFiles([]));
  }

  function follow(id: string) {
    es.current?.close();
    setLines([]);
    const stream = new EventSource(`api/fix/${id}/events`);
    es.current = stream;
    stream.onmessage = (m) => {
      const ev: LiveEvent = JSON.parse(m.data);
      if (ev.type === "run_finished" || ev.type === "run_failed") {
        stream.close();
        getFix(id).then((j) => { setJob(j); if (j.result?.files.length) getFixFiles(id).then((r) => setFiles(r.files), () => setFiles([])); });
        refreshList();
        auth.refresh();
        return;
      }
      if (ev.type === "tool") setLines((ls) => [...ls, { role: ev.role, text: describeStep(ev.tool ?? null, JSON.stringify(ev.args ?? {}), t) }].slice(-14));
      else if (ev.type === "review") setLines((ls) => [...ls, { role: "reviewer", text: ev.verdict === "approve" ? t("step.approve") : t("step.reject") }].slice(-14));
    };
  }

  function example() {
    setSource("paste");
    setFileName("stats.py");
    setCode(EXAMPLE_CODE);
    setIssue(t("fix.exampleIssue"));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const name = source === "upload" ? upload?.name || "my-code" : fileName.replace(/\.py$/, "") || "my-code";
    const chosen: CodeFile[] = source === "upload" ? upload?.files ?? [] : code.trim() ? [{ path: fileName.trim() || "main.py", content: code }] : [];
    if (!chosen.length) return setError(t("err.no_files"));
    if (issue.trim().length < 10) return setError(t("err.issue_required"));
    setBusy(true);
    try {
      const r = await startFix({ name, files: chosen, issue: issue.trim(), model, strategy: team ? "team" : "solo" });
      toast.success(t("fix.started", { files: r.files }));
      const j: FixJob = { id: r.id, status: "running", name: r.name, fileCount: r.files, issue, model, strategy: team ? "team" : "solo", startedAt: Date.now(), result: null, charged: r.cost };
      setHistory((h) => [j, ...h]);
      auth.refresh();
      open(j);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  if (job) return <div className="pb-16">{head}<Result job={job} files={files} lines={lines} onBack={() => { es.current?.close(); setJob(null); setFiles(null); refreshList(); }} /></div>;

  const running = history.some((h) => h.status === "running");
  const needsPlans = [t("err.insufficient_credits"), t("err.plan_required"), t("err.too_many_bugs")].includes(error);
  return (
    <div className="pb-16">
      {head}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card>
          <CardContent>
            <form onSubmit={submit} className="grid gap-7">
              <Step n={1} title={t("fix.step1")} hint={t("fix.step1Hint")}>
                <Tabs value={source} onValueChange={(v) => setSource(v as "upload" | "paste")}>
                  <TabsList>
                    <TabsTrigger value="upload"><Upload /> {t("fix.tabUpload")}</TabsTrigger>
                    <TabsTrigger value="paste"><ClipboardPaste /> {t("fix.tabPaste")}</TabsTrigger>
                  </TabsList>
                  <TabsContent value="upload">
                    {upload?.files.length
                      ? <FileSummary {...upload} onClear={() => setUpload(null)} />
                      : <UploadBox limits={limits} onFiles={(name, fs, skipped) => {
                          setUpload({ name: name || "my-code", files: fs, skipped });
                          if (!fs.length) setError(t("err.no_python_files"));
                          else setError("");
                        }} />}
                  </TabsContent>
                  <TabsContent value="paste" className="grid gap-3">
                    <div className="grid gap-2 sm:max-w-xs">
                      <Label htmlFor="fix-name">{t("fix.fileName")}</Label>
                      <Input id="fix-name" value={fileName} onChange={(e) => setFileName(e.target.value)} spellCheck={false} className="font-mono text-sm" maxLength={100} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="fix-code">{t("fix.code")}</Label>
                      <Textarea id="fix-code" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} rows={12}
                        placeholder={t("fix.codePlaceholder")} className="font-mono text-[13px] leading-relaxed" />
                    </div>
                  </TabsContent>
                </Tabs>
              </Step>

              <Step n={2} title={t("fix.step2")} hint={t("fix.step2Hint")}>
                <Textarea id="fix-issue" aria-label={t("fix.step2")} value={issue} onChange={(e) => setIssue(e.target.value)} maxLength={8000} rows={4} placeholder={t("fix.issuePlaceholder")} />
                <div><Button type="button" variant="link" className="h-auto p-0" onClick={example}>{t("fix.example")}</Button></div>
              </Step>

              <Step n={3} title={t("fix.step3")}>
                <div className="grid gap-2 sm:max-w-md">
                  <Label htmlFor="fix-model">{t("fix.model")}</Label>
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger id="fix-model" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{MODELS.map((m) => <SelectItem key={m.id} value={m.id}>{t(m.label as Key)}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Switch id="fix-team" checked={team} onCheckedChange={setTeam} disabled={!teamAllowed} />
                  <Label htmlFor="fix-team" className="font-normal">{t("fix.team")}</Label>
                  {!teamAllowed && <Badge variant="secondary" asChild><a href="#/pricing">{t("fix.teamPlan")}</a></Badge>}
                </div>
                <p className="text-sm text-muted-foreground">
                  {cost === 0 ? t("fix.costFree") : t("fix.cost", { cost, credits: user.credits })}
                  {cost > user.credits && <> <a href="#/pricing" className="font-medium text-foreground underline underline-offset-4">{t("fix.getCredits")}</a></>}
                </p>
                <div className="flex flex-wrap items-center gap-4">
                  <Button type="submit" size="lg" className="h-12 px-7 text-base" disabled={busy || running}>
                    {busy || running ? <Loader2 className="animate-spin" /> : <Wand2 />} {running ? t("fix.working") : t("fix.submit")}
                  </Button>
                </div>
                {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}{needsPlans && <> <a href="#/pricing" className="underline">{t("nav.pricing")}</a></>}</p>}
                <p className="flex max-w-2xl gap-2 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> {t("fix.privacy")}</p>
              </Step>
            </form>
          </CardContent>
        </Card>

        {history.length > 0 && (
          <Card className="gap-3">
            <CardHeader><CardTitle className="text-base">{t("fix.history")}</CardTitle></CardHeader>
            <CardContent>
              <ul className="grid gap-1">
                {history.map((h) => {
                  const status = h.status === "running" ? "running" : !h.result ? "failed" : h.result.files.length ? "ready" : "none";
                  return (
                    <li key={h.id}>
                      <button onClick={() => open(h)} className="grid w-full gap-0.5 rounded-2xl px-3 py-2 text-left transition hover:bg-muted/60">
                        <span className="truncate text-sm font-medium">{h.name}</span>
                        <span className="truncate text-xs text-muted-foreground">{h.issue.split("\n")[0]}</span>
                        <span className={cn("flex items-center gap-1 text-xs", status === "ready" ? "text-pass" : "text-muted-foreground")}>
                          {status === "running" ? <Loader2 className="size-3 animate-spin" /> : status === "ready" ? <Check className="size-3" /> : null}
                          {t(`fix.status.${status}` as Key)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
