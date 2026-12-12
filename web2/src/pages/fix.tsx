import * as React from "react";
import {
  ArrowLeft, Bug, Check, Square, ClipboardPaste, Download, FileCode2, FilePlus2, FolderUp, Info, Loader2, LockKeyhole, MessageSquarePlus,
  Pencil, Plus, Send, ServerOff, ShieldAlert, ShieldCheck, ThumbsDown, ThumbsUp, Upload, Wand2, X,
} from "lucide-react";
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
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { CodeCompare } from "@/components/code-compare";
import { PageHead } from "./page-head";
import { useAuth } from "@/auth/auth";
import { useI18n, type Key } from "@/i18n";
import { cancelFix, continueFix, getFixFiles, listFixes, sendFeedback, startFix } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { ROLE_STYLE, describeStep, roleKey } from "@/lib/format";
import { usePlans } from "@/lib/plans";
import { codeLines, fixPrice, usePricing } from "@/lib/pricing";
import { DEFAULT_LIMITS, EXAMPLE_CODE, formatSize, fromDrop, fromInput, readPicked, type CodeFile, type Limits } from "@/lib/read-files";
import type { FixFile, FixJob, LiveEvent } from "@/lib/types";
import { download, makeZip } from "@/lib/zip";
import { cn } from "@/lib/utils";

const MODELS = [
  { id: "nim:auto", label: "fix.model.nvidia" },
  { id: "ollama/qwen2.5-coder:7b", label: "fix.model.ollama" },
] as const;

type Source = "upload" | "paste" | "new";
type Live = { id: string; lines: { role?: string; text: string }[]; steps: number };
const MAX_STEPS = 20; // the gateway runs fixes with --max-steps 20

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

  async function take(source: Promise<{ name: string; picked: Parameters<typeof readPicked>[0] }>) {
    setReading(true);
    try {
      const { name, picked } = await source;
      const { files, skipped } = await readPicked(picked, limits);
      onFiles(name, files, skipped);
    } catch (e) {
      toast.error(t(String((e as Error)?.message) === "zip_too_large" ? "fix.zipTooLarge" : "fix.zipError"));
    } finally {
      setReading(false);
    }
  }
  const fromList = (list: FileList | null) => { if (list?.length) take(fromInput(list)); };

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
      <input ref={filesRef} type="file" multiple hidden accept=".zip,.py,.pyi,.js,.mjs,.cjs,.jsx,.ts,.mts,.cts,.tsx,.txt,.md,.toml,.cfg,.ini,.json,.yaml,.yml,.csv,.html,.css"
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
          <p className="text-sm text-muted-foreground">{t("fix.loaded", { files: files.length, size: formatSize(size) })} · {t("fix.pyLines", { n: codeLines(files) })}</p>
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

function downloadFiles(name: string, files: FixFile[]) {
  const fixed = files.filter((f) => f.after != null);
  if (fixed.length === 1) download(fixed[0].path.split("/").pop()!, new Blob([fixed[0].after!], { type: "text/plain" }));
  else download(`${name}-fixed.zip`, makeZip(fixed.map((f) => ({ path: f.path, content: f.after! }))));
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  return <span className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

function StopButton({ id }: { id: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={busy}
      onClick={async () => { setBusy(true); try { await cancelFix(id); } catch (e) { toast.error(errorText(e, t)); setBusy(false); } }}>
      {busy ? <Loader2 className="animate-spin" /> : <Square />} {t("fix.stop")}
    </Button>
  );
}

/** What the AI did for one message: live steps while working, then the verdict and the change. */
function Answer({ job, files, live }: { job: FixJob; files?: FixFile[]; live?: Live }) {
  const { t } = useI18n();
  const r = job.result;
  if (job.status === "running") {
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex items-center gap-2 font-medium"><Loader2 className="size-4 animate-spin" /> {t("fix.working")} <span className="text-sm font-normal text-muted-foreground"><Elapsed since={job.startedAt} /></span></p>
          <StopButton id={job.id} />
        </div>
        <div className="grid gap-1.5">
          <Progress value={Math.min(95, ((live?.steps ?? 0) / MAX_STEPS) * 100 + 4)} className="h-2" aria-label={t("fix.progress", { n: live?.steps ?? 0, max: MAX_STEPS })} />
          <p className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
            <span>{t("fix.progress", { n: live?.steps ?? 0, max: MAX_STEPS })}</span><span>{t("fix.liveHint")}</span>
          </p>
        </div>
        <ul className="grid gap-1.5 text-sm" aria-live="polite">
          {!live?.lines.length && <li className="text-muted-foreground">{t("player.waiting")}</li>}
          {live?.lines.map((l, i) => (
            <li key={i} className="flex animate-step-in gap-3">
              <span className={cn("w-24 shrink-0 text-xs font-semibold", ROLE_STYLE[roleKey(l.role ?? "solo")].text)}>{t(`role.${roleKey(l.role ?? "solo")}` as Key)}</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (!r) {
    const why = job.error === "time_limit" ? "fix.timeLimit" : job.error === "interrupted" ? "fix.interrupted"
      : job.error === "cancelled" ? "fix.cancelled" : "fix.noResult";
    return <Alert variant="destructive"><Info /><AlertTitle>{t("fix.status.failed")}</AlertTitle><AlertDescription>{t(why as Key)}</AlertDescription></Alert>;
  }
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {r.files.length === 0 ? null
          : r.has_tests === false ? <Badge variant="secondary"><Info /> {t("fix.noTests")}</Badge>
          : (r.tests_pass ?? r.accepted) ? <Badge className="bg-pass text-white"><ShieldCheck /> {t("fix.testsPass")}</Badge>
          : <Badge className="bg-broke text-white"><ShieldAlert /> {t("fix.testsFail")}</Badge>}
        {r.files.length > 0 && <span className="text-sm text-muted-foreground">{t("fix.meta", { files: r.files.length, steps: r.steps })}</span>}
        {r.seconds != null && <span className="text-sm text-muted-foreground">{t("fix.took", { s: Math.round(r.seconds) })}</span>}
        {r.patch && (
          <Button size="sm" variant="ghost" className="ml-auto" title={t("fix.patchHint")}
            onClick={() => download(`${job.name}-${job.id.slice(-4)}.patch`, new Blob([r.patch], { type: "text/x-diff" }))}>
            <FileCode2 /> {t("fix.patch")}
          </Button>
        )}
      </div>
      {r.finished === false && r.files.length > 0 && (
        <Alert><Info /><AlertTitle>{t("fix.unfinishedTitle")}</AlertTitle><AlertDescription>{t("fix.unfinished")}</AlertDescription></Alert>
      )}
      {r.has_tests === false && r.files.length > 0 && <p className="text-sm text-muted-foreground">{t("fix.notSureHint")}</p>}
      {r.summary ? <p className="max-w-3xl text-[15px] leading-relaxed whitespace-pre-line">{r.summary}</p>
        : r.files.length > 0 && <p className="text-[15px] text-muted-foreground">{t("fix.noSummary")}</p>}
      {r.files.length === 0 ? <p className="text-muted-foreground">{t("fix.noChanges")}</p>
        : !files ? <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t("fix.filesLoading")}</p>
        : files.map((f) => <CodeCompare key={f.path} {...f} />)}
    </div>
  );
}

/** The end of the conversation: say it works, or ask for the next thing. */
function NextStep({ leaf, model, setModel, onSend, onFeedback, credits }: {
  leaf: FixJob; model: string; setModel: (m: string) => void; credits: number;
  onSend: (message: string) => Promise<boolean>; onFeedback: (rating: "up" | "down") => void;
}) {
  const { t } = useI18n();
  const pricing = usePricing();
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const cost = fixPrice(pricing, model, false, leaf.lines ?? 0);
  const start = (key: Key) => { setText(t(key)); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(9999, 9999); }); };

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (text.trim().length < 3) return;
    setBusy(true);
    if (await onSend(text.trim())) setText("");
    setBusy(false);
  }

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><MessageSquarePlus className="size-5" /> {leaf.feedback?.rating === "up" ? t("fix.thanks") : t("fix.nextTitle")}</CardTitle>
        <CardDescription>{t("fix.nextHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={leaf.feedback?.rating === "up" ? "default" : "outline"} onClick={() => onFeedback("up")}><ThumbsUp /> {t("fix.like")}</Button>
          <Button type="button" variant={leaf.feedback?.rating === "down" ? "default" : "outline"} onClick={() => { onFeedback("down"); start("fix.prefill.broken"); }}><ThumbsDown /> {t("fix.dislike")}</Button>
          <Button type="button" variant="outline" onClick={() => start("fix.prefill.change")}><Pencil /> {t("fix.next.change")}</Button>
          <Button type="button" variant="outline" onClick={() => start("fix.prefill.bug")}><Bug /> {t("fix.next.bug")}</Button>
          <Button type="button" variant="outline" onClick={() => start("fix.prefill.add")}><Plus /> {t("fix.next.add")}</Button>
        </div>
        <form onSubmit={send} className="grid gap-3">
          <Textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={8000} aria-label={t("fix.nextTitle")}
            placeholder={t("fix.nextPlaceholder")}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(e); }} />
          <div className="flex flex-wrap items-center gap-3">
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger className="w-auto min-w-56" aria-label={t("fix.model")}><SelectValue /></SelectTrigger>
              <SelectContent>{MODELS.map((m) => <SelectItem key={m.id} value={m.id}>{t(m.label as Key)}</SelectItem>)}</SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground">{cost === 0 ? t("fix.costFree") : t("fix.costShort", { cost, credits })}</span>
            <Button type="submit" className="ml-auto" disabled={busy || text.trim().length < 3}>{busy ? <Loader2 className="animate-spin" /> : <Send />} {t("fix.send")}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Conversation({ thread, files, live, onBack, onSend, onFeedback, model, setModel, credits }: {
  thread: FixJob[]; files: Record<string, FixFile[]>; live: Live | null; onBack: () => void; model: string; setModel: (m: string) => void;
  onSend: (leaf: FixJob, message: string) => Promise<boolean>; onFeedback: (leaf: FixJob, rating: "up" | "down") => void; credits: number;
}) {
  const { t } = useI18n();
  const leaf = thread.at(-1)!;
  const root = thread[0];
  const changedSomething = thread.some((j) => j.result?.files.length);
  const latestAll = async () => { try { downloadFiles(root.name, (await getFixFiles(leaf.id, true)).files); } catch { toast.error(t("err.network")); } };
  const end = React.useRef<HTMLLIElement>(null);
  const count = thread.length;
  React.useEffect(() => { if (count > 1) end.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [count]);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" onClick={onBack} className="-ml-3"><ArrowLeft /> {t("fix.back")}</Button>
        <span className="min-w-0 truncate font-medium">{root.name}</span>
        {changedSomething && leaf.status !== "running" && (
          <Button className="ml-auto" onClick={latestAll}><Download /> {t("fix.downloadLatest")}</Button>
        )}
      </div>
      <p className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-wrong/40" /><span className="size-3 rounded-sm bg-pass/45" /></span>
        {t("fix.legend")}
      </p>
      <ol className="grid gap-8">
        {thread.map((j, i) => (
          <li key={j.id} className="grid gap-4" ref={i === thread.length - 1 ? end : undefined}>
            <div className="flex justify-end">
              <div className="max-w-2xl rounded-3xl rounded-br-md bg-foreground px-5 py-3 text-[15px] leading-relaxed text-background whitespace-pre-line">{j.issue}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[2.25rem_minmax(0,1fr)]">
              <span className="hidden size-8 items-center justify-center rounded-full bg-muted sm:flex"><Wand2 className="size-4" /></span>
              <Answer job={j} files={files[j.id]} live={live?.id === j.id ? live : undefined} />
            </div>
          </li>
        ))}
      </ol>
      {leaf.status !== "running" && (
        <NextStep leaf={leaf} model={model} setModel={setModel} credits={credits}
          onSend={(m) => onSend(leaf, m)} onFeedback={(r) => onFeedback(leaf, r)} />
      )}
    </div>
  );
}

export function FixPage({ mode, starting }: { mode: "live" | "static"; starting: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  const plans = usePlans();
  const pricing = usePricing();
  const [source, setSource] = React.useState<Source>("upload");
  const [upload, setUpload] = React.useState<{ name: string; files: CodeFile[]; skipped: number } | null>(null);
  const [fileName, setFileName] = React.useState("main.py");
  const [code, setCode] = React.useState("");
  const [issue, setIssue] = React.useState("");
  const [model, setModel] = React.useState<string>("nim:auto");
  const [team, setTeam] = React.useState(false);
  const [limits, setLimits] = React.useState<Limits>(DEFAULT_LIMITS);
  const [history, setHistory] = React.useState<FixJob[]>([]);
  const [openRoot, setOpenRoot] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<Record<string, FixFile[]>>({});
  const [live, setLive] = React.useState<Live | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const es = React.useRef<EventSource | null>(null);
  React.useEffect(() => () => es.current?.close(), []);

  const user = auth.user;
  const refreshList = React.useCallback(() => listFixes().then((r) => {
    if (r.limits) setLimits(r.limits);
    setHistory(r.fixes.map((j) => ({ ...j, root: j.root ?? j.id, parent: j.parent ?? null, feedback: j.feedback ?? null })));
  }, () => {}), []);
  React.useEffect(() => { if (user) refreshList(); }, [user, refreshList]);

  const thread = React.useMemo(() => openRoot ? history.filter((j) => j.root === openRoot).sort((a, b) => a.startedAt - b.startedAt) : [], [history, openRoot]);

  // load the change of every finished answer in the open conversation
  React.useEffect(() => {
    for (const j of thread) {
      if (j.status !== "running" && j.result?.files.length && !files[j.id]) {
        getFixFiles(j.id).then((r) => setFiles((m) => ({ ...m, [j.id]: r.files })), () => setFiles((m) => ({ ...m, [j.id]: [] })));
      }
    }
  }, [thread, files]);

  // follow the answer being written
  const runningId = thread.find((j) => j.status === "running")?.id;
  React.useEffect(() => {
    if (!runningId) return;
    es.current?.close();
    setLive({ id: runningId, lines: [], steps: 0 });
    const stream = new EventSource(`api/fix/${runningId}/events`);
    es.current = stream;
    stream.onmessage = (m) => {
      const ev: LiveEvent = JSON.parse(m.data);
      if (ev.type === "run_finished" || ev.type === "run_failed") {
        stream.close();
        refreshList();
        auth.refresh();
        return;
      }
      const add = (line: { role?: string; text: string }) => setLive((l) => l && l.id === runningId
        ? { ...l, lines: [...l.lines, line].slice(-14), steps: l.steps + (ev.type === "tool" ? 1 : 0) } : l);
      if (ev.type === "attempt" && (ev.attempt ?? 1) > 1) {
        // the project's tests still failed: the AI tries once more, with what it learned
        setLive((l) => l && l.id === runningId ? { ...l, steps: 0, lines: [...l.lines, { role: "reviewer", text: t("fix.retry") }].slice(-14) } : l);
        return;
      }
      if (ev.type === "tool") add({ role: ev.role, text: describeStep(ev.tool ?? null, JSON.stringify(ev.args ?? {}), t) });
      else if (ev.type === "review") add({ role: "reviewer", text: ev.verdict === "approve" ? t("step.approve") : t("step.reject") });
    };
    return () => stream.close();
  }, [runningId]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = plans?.plans.find((p) => p.code === user?.plan);
  const teamAllowed = !!plan?.teamAllowed;
  const head = <PageHead title={t("fix.title")} lede={t("fix.lede")} />;
  if (mode === "static" || !auth.available || !user) return <div className="pb-16">{head}<Gate mode={mode} starting={starting} /></div>;

  const chosen: CodeFile[] = source === "upload" ? upload?.files ?? []
    : source === "paste" ? (code.trim() ? [{ path: fileName.trim() || "main.py", content: code }] : [])
    : [{ path: fileName.trim() || "main.py", content: "" }];
  const lines = codeLines(chosen);
  const cost = fixPrice(pricing, model, team, lines);

  const added = (r: { id: string; cost: number; name: string; files: number; lines: number; parent: string | null; root: string }, text: string): FixJob => ({
    id: r.id, status: "running", name: r.name, fileCount: r.files, lines: r.lines, issue: text, model, strategy: team ? "team" : "solo",
    startedAt: Date.now(), result: null, charged: r.cost, parent: r.parent ?? null, root: r.root ?? r.id, feedback: null,
  });

  function example() {
    setSource("paste");
    setFileName("stats.py");
    setCode(EXAMPLE_CODE);
    setIssue(t("fix.exampleIssue"));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const name = source === "upload" ? upload?.name || "my-code" : fileName.replace(/\.[a-z]+$/i, "") || "my-code";
    if (!chosen.length) return setError(t("err.no_files"));
    if (issue.trim().length < 10) return setError(t("err.issue_required"));
    setBusy(true);
    try {
      const r = await startFix({ name, files: chosen, issue: issue.trim(), model, strategy: team ? "team" : "solo" });
      toast.success(t("fix.started", { files: r.files }));
      setHistory((h) => [added(r, issue.trim()), ...h]);
      setOpenRoot(r.root ?? r.id);
      window.scrollTo({ top: 0, behavior: "smooth" });
      auth.refresh();
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function followUp(leaf: FixJob, message: string) {
    try {
      const r = await continueFix(leaf.id, { message, model, strategy: "solo" });
      setHistory((h) => [added(r, message), ...h]);
      auth.refresh();
      return true;
    } catch (err) {
      toast.error(errorText(err, t));
      return false;
    }
  }

  async function feedback(leaf: FixJob, rating: "up" | "down") {
    setHistory((h) => h.map((j) => j.id === leaf.id ? { ...j, feedback: { rating, note: "", at: Date.now() } } : j));
    try { await sendFeedback(leaf.id, rating); if (rating === "up") toast.success(t("fix.thanks")); } catch { /* not important enough to interrupt */ }
  }

  if (openRoot && thread.length) {
    return (
      <div className="pb-16">
        {head}
        <Conversation thread={thread} files={files} live={live} model={model} setModel={setModel} credits={user.credits}
          onBack={() => { es.current?.close(); setOpenRoot(null); refreshList(); }} onSend={followUp} onFeedback={feedback} />
      </div>
    );
  }

  // one entry per conversation, newest first
  const conversations = [...new Map(history.map((j) => [j.root, history.filter((x) => x.root === j.root)])).values()]
    .map((js) => js.sort((a, b) => a.startedAt - b.startedAt))
    .sort((a, b) => b.at(-1)!.startedAt - a.at(-1)!.startedAt);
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
                <Tabs value={source} onValueChange={(v) => setSource(v as Source)}>
                  <TabsList className="h-auto flex-wrap">
                    <TabsTrigger value="upload"><Upload /> {t("fix.tabUpload")}</TabsTrigger>
                    <TabsTrigger value="paste"><ClipboardPaste /> {t("fix.tabPaste")}</TabsTrigger>
                    <TabsTrigger value="new"><FilePlus2 /> {t("fix.tabNew")}</TabsTrigger>
                  </TabsList>
                  <TabsContent value="upload">
                    {upload?.files.length
                      ? <FileSummary {...upload} onClear={() => setUpload(null)} />
                      : <UploadBox limits={limits} onFiles={(name, fs, skipped) => {
                          setUpload({ name: name || "my-code", files: fs, skipped });
                          setError(fs.length ? "" : t("err.no_code_files"));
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
                  <TabsContent value="new" className="grid gap-3">
                    <p className="text-sm text-muted-foreground">{t("fix.newHint")}</p>
                    <div className="grid gap-2 sm:max-w-xs">
                      <Label htmlFor="fix-new-name">{t("fix.fileName")}</Label>
                      <Input id="fix-new-name" value={fileName} onChange={(e) => setFileName(e.target.value)} spellCheck={false} className="font-mono text-sm" maxLength={100} />
                    </div>
                  </TabsContent>
                </Tabs>
              </Step>

              <Step n={2} title={source === "new" ? t("fix.step2New") : t("fix.step2")} hint={source === "new" ? t("fix.step2NewHint") : t("fix.step2Hint")}>
                <Textarea id="fix-issue" aria-label={t("fix.step2")} value={issue} onChange={(e) => setIssue(e.target.value)} maxLength={8000} rows={4}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }}
                  placeholder={source === "new" ? t("fix.newPlaceholder") : t("fix.issuePlaceholder")} />
                {source !== "new" && <div><Button type="button" variant="link" className="h-auto p-0" onClick={example}>{t("fix.example")}</Button></div>}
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
                  {cost === 0 ? t("fix.costFree") : t("fix.costSized", { cost, lines, credits: user.credits })}{" "}
                  <a href="#/pricing" className="font-medium text-foreground underline underline-offset-4">{cost > user.credits ? t("fix.getCredits") : t("fix.howPriced")}</a>
                </p>
                <div>
                  <Button type="submit" size="lg" className="h-12 px-7 text-base" disabled={busy || running}>
                    {busy || running ? <Loader2 className="animate-spin" /> : <Wand2 />} {running ? t("fix.working") : source === "new" ? t("fix.submitNew") : t("fix.submit")}
                  </Button>
                </div>
                {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}{needsPlans && <> <a href="#/pricing" className="underline">{t("nav.pricing")}</a></>}</p>}
                <p className="flex max-w-2xl gap-2 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> {t("fix.privacy")}</p>
              </Step>
            </form>
          </CardContent>
        </Card>

        {conversations.length > 0 && (
          <Card className="gap-3">
            <CardHeader><CardTitle className="text-base">{t("fix.history")}</CardTitle></CardHeader>
            <CardContent>
              <ul className="grid gap-1">
                {conversations.map((c) => {
                  const last = c.at(-1)!;
                  const status = last.status === "running" ? "running" : !last.result ? "failed" : c.some((j) => j.result?.files.length) ? "ready" : "none";
                  return (
                    <li key={c[0].id}>
                      <button onClick={() => { setOpenRoot(c[0].root); window.scrollTo({ top: 0 }); }} className="grid w-full gap-0.5 rounded-2xl px-3 py-2 text-left transition hover:bg-muted/60">
                        <span className="truncate text-sm font-medium">{c[0].name}</span>
                        <span className="truncate text-xs text-muted-foreground">{last.issue.split("\n")[0]}</span>
                        <span className={cn("flex items-center gap-1 text-xs", status === "ready" ? "text-pass" : "text-muted-foreground")}>
                          {status === "running" ? <Loader2 className="size-3 animate-spin" /> : status === "ready" ? <Check className="size-3" /> : null}
                          {t(`fix.status.${status}` as Key)}{c.length > 1 && <span className="text-muted-foreground"> · {t("fix.messages", { n: c.length })}</span>}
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
