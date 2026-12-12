#!/usr/bin/env node
// Bugsmith gateway: zero-dependency Node.js server.
//  - serves the React app (web2/dist, the shadcn/ui site; falls back to the older web/dist)
//  - forwards accounts (/api/auth/*) to the Spring Boot service, with per-IP rate limiting
//  - REST API over benchmark results and agent trajectories
//  - starts real benchmark runs (Python engine) and streams every agent step live over SSE
//  - proxies analytics to the Spring Boot service, falling back to its own implementation
//
//   node gateway/server.mjs                 -> http://127.0.0.1:4280 (or the next free port)
//   node gateway/server.mjs build-static    -> bakes the API into web/dist/data for static hosting
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { compare, loadRunDetail, overview, safeName, summarize, taskDifficulty, publicRun, loadRuns } from "./lib/data.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(process.env.BUGSMITH_ROOT || path.join(HERE, ".."));
const RESULTS = path.join(ROOT, "results");
const DIST = [path.join(ROOT, "web2", "dist"), path.join(ROOT, "web", "dist")].find((d) => fs.existsSync(path.join(d, "index.html")))
  ?? path.join(ROOT, "web2", "dist");
const PORT = Number(process.env.PORT || 4280); // uncommon port: 8080 is often taken (Postgres, Tomcat, Jenkins)
const HOST = process.env.HOST || "127.0.0.1";
const ANALYTICS_URL = process.env.ANALYTICS_URL || "http://127.0.0.1:4290";
const PYTHON = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const DEFAULT_SOURCE = process.env.BUGSMITH_SOURCE || "nvidia";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".map": "application/json" };

// ------------------------------------------------------------------ helpers
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin", "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  // Served over HTTPS (BUGSMITH_HSTS=1): browsers must never come back over plain HTTP
  ...(process.env.BUGSMITH_HSTS === "1" ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
};
// The React app is fully self-hosted: no third-party scripts, styles, fonts or trackers.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; "
  + "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const send = (res, code, body, type = "application/json; charset=utf-8", extra = {}) => {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  res.writeHead(code, { "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store",
    ...SECURITY_HEADERS, ...(type.startsWith("text/html") ? { "Content-Security-Policy": CSP } : {}), ...extra });
  res.end(buf);
};
const json = (res, data, code = 200) => send(res, code, data);

// ------------------------------------------------------------------ rate limits
// Fixed one-minute windows per client address, for starting fixes and for the API as a whole. Sign-in and
// sign-up have their own, stricter limit (rateLimited, below). BUGSMITH_RATE_LIMITS=off turns these off.
export const RATE_RULES = { fix: 12, api: 600 };
const hits = new Map();
export function rateLimit(key, perMinute, now = Date.now()) {
  const h = hits.get(key);
  if (!h || now >= h.reset) { hits.set(key, { count: 1, reset: now + 60_000 }); return { ok: true }; }
  h.count += 1;
  return h.count <= perMinute ? { ok: true } : { ok: false, retryAfter: Math.ceil((h.reset - now) / 1000) };
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now >= h.reset) hits.delete(k); }, 60_000).unref();
/** The caller's address. Behind a reverse proxy, set BUGSMITH_TRUST_PROXY=1 to use X-Forwarded-For. */
const clientIp = (req) => (process.env.BUGSMITH_TRUST_PROXY === "1" && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim())
  || req.socket.remoteAddress || "unknown";
function rateRule(req, p) {
  if (req.method === "POST" && (p === "/api/fix" || /^\/api\/fix\/fix_\w+\/continue$/.test(p))) return "fix";
  return p.startsWith("/api/") ? "api" : null;
}

// ------------------------------------------------------------------ metrics (Prometheus text format)
const metrics = { requests: new Map(), fixesStarted: 0, fixesFinished: 0, fixesFailed: 0, fixSeconds: 0, rateLimited: 0, started: Date.now() };
const countRequest = (code) => metrics.requests.set(code, (metrics.requests.get(code) || 0) + 1);
function metricsText() {
  const lines = ["# HELP bugsmith_http_requests_total HTTP responses by status code", "# TYPE bugsmith_http_requests_total counter"];
  for (const [code, n] of [...metrics.requests].sort()) lines.push(`bugsmith_http_requests_total{code="${code}"} ${n}`);
  const running = [...fixes.values()].filter((f) => f.status === "running").length;
  lines.push(
    "# TYPE bugsmith_fixes_started_total counter", `bugsmith_fixes_started_total ${metrics.fixesStarted}`,
    "# TYPE bugsmith_fixes_finished_total counter", `bugsmith_fixes_finished_total ${metrics.fixesFinished}`,
    "# TYPE bugsmith_fixes_failed_total counter", `bugsmith_fixes_failed_total ${metrics.fixesFailed}`,
    "# TYPE bugsmith_fix_seconds_total counter", `bugsmith_fix_seconds_total ${metrics.fixSeconds.toFixed(1)}`,
    "# TYPE bugsmith_fixes_running gauge", `bugsmith_fixes_running ${running}`,
    "# TYPE bugsmith_rate_limited_total counter", `bugsmith_rate_limited_total ${metrics.rateLimited}`,
    "# TYPE bugsmith_uptime_seconds gauge", `bugsmith_uptime_seconds ${Math.round((Date.now() - metrics.started) / 1000)}`);
  return lines.join("\n") + "\n";
}
const isLoopback = (ip) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
const NAME = /^[A-Za-z0-9._-]+$/;

export function sources() {
  if (!fs.existsSync(RESULTS)) return [];
  return fs.readdirSync(RESULTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(RESULTS, d.name, "results.json")))
    .map((d) => ({ name: d.name, mtime: fs.statSync(path.join(RESULTS, d.name, "results.json")).mtimeMs }))
    .sort((a, b) => (a.name === DEFAULT_SOURCE ? -1 : b.name === DEFAULT_SOURCE ? 1 : b.mtime - a.mtime));
}
const sourceDir = (name) => {
  const n = name || DEFAULT_SOURCE;
  if (!NAME.test(n)) throw Object.assign(new Error("bad source"), { code: 400 });
  return path.join(RESULTS, n);
};

async function analytics(pathAndQuery, init) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(ANALYTICS_URL + pathAndQuery, { ...init, headers: { "x-bugsmith-hop": "1" }, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ------------------------------------------------------------------ accounts
// Accounts live in the Spring Boot service (Spring Security, BCrypt, PostgreSQL). The gateway forwards the
// requests with their session cookie, so the browser only ever talks to one origin.
const attempts = new Map(); // ip -> timestamps of recent sign-in/sign-up attempts
export function rateLimited(ip, now = Date.now(), limit = 10, windowMs = 60_000) {
  const recent = (attempts.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 10_000) attempts.clear(); // bound memory under abuse
  return recent.length > limit;
}

/** Everything a password unlocks gets the strict limit: sign-in, sign-up, password change, account deletion. */
const PASSWORD_ROUTES = new Set(["/api/auth/login", "/api/auth/register", "/api/auth/password", "/api/auth/delete"]);

async function forwardAuth(req, res, p) {
  if (req.method === "POST" && PASSWORD_ROUTES.has(p)
      && rateLimited(clientIp(req))) { metrics.rateLimited += 1; return json(res, { error: "too_many_requests" }, 429); }
  // Deleting an account also deletes the code that person uploaded; their data export includes their fixes.
  const who = (p === "/api/auth/delete" && req.method === "POST") || p === "/api/auth/export" ? await currentUser(req) : null;
  const body = ["POST", "PATCH", "PUT"].includes(req.method) ? JSON.stringify(await readBody(req, 10_000)) : undefined;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(ANALYTICS_URL + p, {
      method: req.method, body, signal: ctrl.signal, redirect: "manual",
      headers: { "Content-Type": "application/json", "x-bugsmith-hop": "1", ...(req.headers.cookie ? { Cookie: req.headers.cookie } : {}) },
    });
    let text = await r.text();
    const extra = {};
    const cookies = r.headers.getSetCookie?.() ?? [];
    if (cookies.length) extra["Set-Cookie"] = cookies;
    if (who && r.ok && p === "/api/auth/delete") forgetFixes(who);
    if (who && r.ok && p === "/api/auth/export") {
      const data = JSON.parse(text);
      data.fixes = [...fixes.values()].filter((f) => owns(who, f)).map(({ id, name, issue, model, strategy, startedAt, status, charged, result, feedback, parent }) =>
        ({ id, name, request: issue, model, strategy, startedAt: new Date(startedAt).toISOString(), status, credits: charged,
          changedFiles: result?.files ?? [], aiSummary: result?.summary ?? null, feedback, followUpOf: parent }));
      text = JSON.stringify(data, null, 2);
      extra["Content-Disposition"] = 'attachment; filename="bugsmith-my-data.json"';
    }
    return send(res, r.status, text || "{}", "application/json; charset=utf-8", extra);
  } catch {
    return json(res, { error: "auth_unavailable" }, 503);
  } finally {
    clearTimeout(timer);
  }
}

/** The signed-in user for this request, or null. Fails closed when the Spring Boot service is down. */
async function currentUser(req) {
  if (!req.headers.cookie) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const r = await fetch(ANALYTICS_URL + "/api/auth/me", { headers: { Cookie: req.headers.cookie, "x-bugsmith-hop": "1" }, signal: ctrl.signal });
    return r.ok ? (await r.json()).user ?? null : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const sameOrigin = (req) => {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
};

// ------------------------------------------------------------------ live runs
const live = new Map(); // id -> benchmark run { id, status, events, clients, proc, ... }
const fixes = new Map(); // id -> "Fix my code" job, visible only to the user who started it

// ---- credits: every attempt with a real model costs credits; free test models (mock/...) cost nothing
export const COST_PER_ATTEMPT = { solo: 1, reflexion: 2, team: 3 };
const INTERNAL_TOKEN = process.env.BUGSMITH_INTERNAL_TOKEN || "";
// Credits pay for cloud AI; the offline test model (mock/) and local Ollama models (ollama/) are free.
const isPaidModel = (m) => !/^(mock|ollama)\//.test(String(m));
const TASK_COUNT = (() => {
  try { return fs.readdirSync(path.join(ROOT, "benchmark", "tasks")).filter((d) => NAME.test(d)).length || 15; } catch { return 15; }
})();
// "Fix my code" is charged by the size of the code: the AI reads more, and works longer, on a big project.
export const SIZE_TIERS = [
  { upTo: 300, units: 1 }, { upTo: 1000, units: 2 }, { upTo: 3000, units: 3 }, { upTo: 10000, units: 5 }, { upTo: null, units: 8 },
];
const countLines = (text) => text.split("\n").reduce((n, l) => n + (l.trim() ? 1 : 0), 0);
/** Non-blank lines of Python in uploaded files. */
export const pyLines = (files) => files.reduce((n, f) => n + (f.path.endsWith(".py") ? countLines(f.content) : 0), 0);
export const sizeUnits = (lines) => SIZE_TIERS.find((t) => t.upTo == null || lines <= t.upTo).units;
export const fixCost = (model, strategy, lines) => (isPaidModel(model) ? (strategy === "team" ? COST_PER_ATTEMPT.team : COST_PER_ATTEMPT.solo) * sizeUnits(lines) : 0);

export function runCost({ models, strategies, tasks }, taskCount = TASK_COUNT) {
  const perAttempt = strategies.reduce((sum, s) => sum + (COST_PER_ATTEMPT[s] ?? 1), 0);
  return models.filter(isPaidModel).length * (tasks.length || taskCount) * perAttempt;
}

/** Asks Spring Boot to take credits from the signed-in user (it checks the plan and the balance atomically). */
async function charge(req, body) {
  try {
    const r = await fetch(ANALYTICS_URL + "/api/billing/charge", {
      method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", Cookie: req.headers.cookie || "", "x-bugsmith-hop": "1" },
    });
    const data = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, user: data.user } : { ok: false, status: r.status, error: data.error || "charge_failed" };
  } catch {
    return { ok: false, status: 503, error: "auth_unavailable" };
  }
}

/** Gives credits back for attempts that never ran (network or quota failures, crashes). */
async function refund(reference, amount) {
  if (!INTERNAL_TOKEN || amount <= 0) return 0;
  try {
    const r = await fetch(ANALYTICS_URL + "/api/internal/refund", {
      method: "POST", body: JSON.stringify({ reference, amount }), signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", "X-Internal-Token": INTERNAL_TOKEN, "x-bugsmith-hop": "1" },
    });
    return r.ok ? (await r.json()).refunded ?? 0 : 0;
  } catch {
    return 0;
  }
}

const fail = (error, code) => Object.assign(new Error(error), { code });

/** Starts a Python process and streams its @@EVENT lines to every listener of `job`. */
function spawnJob(job, args, onClose) {
  const [cmd, ...pre] = /^py(\.exe)? -3$/i.test(PYTHON) ? PYTHON.split(" ") : [PYTHON]; // "py -3" = command + argument
  const proc = spawn(cmd, [...pre, ...args], { cwd: ROOT, env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } });
  Object.assign(job, { status: "running", events: [], clients: new Set(), proc, startedAt: Date.now(), done: 0, stderr: "" });
  job.push = (ev) => {
    ev.i = job.events.length;
    job.events.push(ev);
    if (ev.type === "done") job.done += 1;
    const line = `id: ${ev.i + 1}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const c of job.clients) c.write(line);
  };
  let buf = "";
  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith("@@EVENT ")) {
        try { job.push(JSON.parse(line.slice(8))); } catch { /* ignore malformed */ }
      } else if (/^(\[nvidia\]|\[budget\]|!!|\[network\])/.test(line)) {
        job.push({ type: "note", text: line });
      }
    }
  });
  proc.stderr.on("data", (c) => { job.stderr = (job.stderr + c.toString("utf8")).slice(-4000); });
  let closed = false;
  const finish = async (code, error) => {
    if (closed) return;
    closed = true;
    job.status = code === 0 ? "finished" : "failed";
    const extra = (await onClose?.(code)) || {};
    job.push({ type: "run_" + job.status, code, error: error ?? (code === 0 ? "" : job.stderr.split("\n").filter(Boolean).slice(-3).join(" | ")), ...extra });
    job.ended = true;
    for (const c of job.clients) c.end();
    job.clients.clear();
  };
  proc.on("close", (code) => finish(code));
  proc.on("error", (e) => finish(-1, `Could not start Python (${PYTHON}): ${e.message}`));
  return job;
}

async function startRun(req, body, user) {
  const models = String(body.models || "").split(",").map((s) => s.trim()).filter(Boolean);
  const strategies = [...new Set((Array.isArray(body.strategies) ? body.strategies : ["solo"]).filter((s) => ["solo", "team"].includes(s)))];
  const tasks = (Array.isArray(body.tasks) ? body.tasks : []).filter((t) => NAME.test(t));
  const ok = (m) => /^[A-Za-z0-9._:\/-]+$/.test(m);
  if (!models.length || !models.every(ok) || models.length > 4) throw fail("invalid_models", 400);
  if (!strategies.length) strategies.push("solo");
  if ([...live.values()].some((r) => r.status === "running")) throw fail("run_in_progress", 409);
  const id = "web_" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const cost = runCost({ models, strategies, tasks });
  const attempts = models.length * strategies.length * (tasks.length || TASK_COUNT);
  const c = await charge(req, { cost, kind: "RUN", description: `Benchmark run: ${attempts} attempt(s)`, reference: id,
    team: strategies.includes("team"), bugs: tasks.length || TASK_COUNT });
  if (!c.ok) throw fail(c.error, c.status);
  const args = ["-m", "bugsmith", "bench", "--models", models.join(","), "--strategies", strategies.join(","),
    "--out", path.join("results", id), "--workers", String(Math.min(4, Math.max(1, Number(body.workers) || 2))),
    "--max-steps", String(Math.min(60, Math.max(5, Number(body.maxSteps) || 30))), "--json-events", "--quiet"];
  if (tasks.length) args.push("--tasks", tasks.join(","));
  const run = { id, kind: "run", args, total: attempts, by: user.email, charged: cost, used: 0 };
  live.set(id, run);
  spawnJob(run, args, async () => {
    // pay only for attempts that really ran; refund the rest
    for (const ev of run.events) {
      const row = ev.type === "done" ? ev.row : null;
      if (row && isPaidModel(row.model) && row.outcome !== "api_error") run.used += COST_PER_ATTEMPT[row.strategy] ?? 1;
    }
    const refunded = await refund(id, run.charged - run.used);
    await analytics("/api/analytics/ingest", { method: "POST" }); // let Spring Boot pick up the new results
    return { charged: run.charged, refunded };
  });
  return { id, total: run.total, cost, credits: c.user?.credits };
}

// ---- "Fix my code": the user uploads or pastes their code, the AI fixes a copy, the user downloads the result
const FIX_DIR = path.join(ROOT, "fix_runs");
const FIX_IGNORE = new Set(["__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
  ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "fix_runs", "bugsmith_runs"]);
export const FIX_LIMITS = { files: 200, bytes: 2 * 1024 * 1024, fileBytes: 500 * 1024 };

/** Checks uploaded files before anything is written. Returns clean relative paths; throws an error code the site translates. */
export function checkUpload(files) {
  if (!Array.isArray(files) || files.length === 0) throw fail("no_files", 400);
  if (files.length > FIX_LIMITS.files) throw fail("project_too_large", 400);
  const seen = new Set();
  let bytes = 0, python = 0;
  const out = files.map((f) => {
    if (!f || typeof f.path !== "string" || typeof f.content !== "string") throw fail("file_invalid", 400);
    const rel = f.path.replace(/\\/g, "/").replace(/^(\.\/)+/, "").trim();
    const parts = rel.split("/");
    if (!rel || rel.length > 200 || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || /[\0<>:"|?*]/.test(rel)
      || parts.some((x) => !x || x === "." || x === ".." || FIX_IGNORE.has(x))) throw fail("file_invalid", 400);
    if (seen.has(rel.toLowerCase())) throw fail("file_invalid", 400);
    seen.add(rel.toLowerCase());
    const size = Buffer.byteLength(f.content, "utf8");
    if (size > FIX_LIMITS.fileBytes) throw fail("file_too_large", 400);
    bytes += size;
    if (bytes > FIX_LIMITS.bytes) throw fail("project_too_large", 400);
    if (rel.endsWith(".py")) python += 1;
    return { path: rel, content: f.content };
  });
  if (!python) throw fail("no_python_files", 400);
  return out;
}

const cleanName = (n) => String(n || "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 60) || "my-code";
const FIX_TIME_LIMIT = Number(process.env.BUGSMITH_FIX_TIME_LIMIT_MS || 10 * 60 * 1000);
/** A fix belongs to one account: same id and same email (ids can be reused if the database is ever recreated). */
const owns = (user, f) => f.userId === user.id && f.userEmail === user.email;
const newFixId = () => "fix_" + new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14) + "_" + Math.random().toString(36).slice(2, 6);

/** Python lines of a folder on disk (a follow-up works on the previous version of the project). */
function dirPyLines(dir) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (FIX_IGNORE.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith(".py")) n += countLines(fs.readFileSync(p, "utf8"));
    }
  };
  walk(dir);
  return n;
}

/** Fixes survive a restart of the website: each job's details are kept next to its files. */
function saveFix(job) {
  const keep = { ...fixView(job), userId: job.userId, userEmail: job.userEmail };
  try { fs.writeFileSync(path.join(FIX_DIR, job.id, "job.json"), JSON.stringify(keep), "utf8"); } catch { /* the folder may be gone */ }
}
/** Uploaded code is not kept forever: fixes older than BUGSMITH_FIX_RETENTION_DAYS (default 30) are deleted. */
export function pruneFixes(days = Number(process.env.BUGSMITH_FIX_RETENTION_DAYS || 30), now = Date.now()) {
  let removed = 0;
  let dirs = [];
  try { dirs = fs.readdirSync(FIX_DIR).filter((d) => d.startsWith("fix_")); } catch { return 0; }
  for (const d of dirs) {
    const job = fixes.get(d);
    if (job?.status === "running") continue;
    const dir = path.join(FIX_DIR, d);
    const age = now - (job?.startedAt || fs.statSync(dir).mtimeMs);
    if (age > days * 86_400_000) {
      fs.rmSync(dir, { recursive: true, force: true });
      fixes.delete(d);
      removed += 1;
    }
  }
  return removed;
}

function loadFixes() {
  let dirs = [];
  try { dirs = fs.readdirSync(FIX_DIR).filter((d) => d.startsWith("fix_")); } catch { return; }
  for (const d of dirs) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(FIX_DIR, d, "job.json"), "utf8"));
      if (j.status === "running") Object.assign(j, { status: "failed", error: "interrupted" }); // the website stopped mid-fix
      fixes.set(j.id, { ...j, events: [], clients: new Set() });
    } catch { /* not a finished job folder */ }
  }
}

/** Runs the AI on work/project. Shared by a new fix and by a follow-up request. */
async function launchFix(req, user, { name, issue, prompt, model, strategy, lines, fileCount, parent, prepare }) {
  if ([...fixes.values()].some((f) => owns(user, f) && f.status === "running")) throw fail("fix_in_progress", 409);
  if ([...fixes.values()].filter((f) => f.status === "running").length >= 2) throw fail("server_busy", 429);
  const id = newFixId();
  const cost = fixCost(model, strategy, lines);
  const c = await charge(req, { cost, kind: "FIX", description: `Fix my code: ${name}`, reference: id, team: strategy === "team", bugs: 1 });
  if (!c.ok) throw fail(c.error, c.status);
  const work = path.join(FIX_DIR, id);
  const project = path.join(work, "project");
  fs.mkdirSync(project, { recursive: true });
  prepare(project);
  fs.writeFileSync(path.join(work, "issue.md"), prompt, "utf8");
  const result = path.join(work, "result.json");
  const args = ["-m", "bugsmith", "fix", "--repo", project, "--issue", path.join(work, "issue.md"), "--model", model,
    "--strategy", strategy, "--workdir", path.join(work, "copy"), "--result-json", result, "--json-events", "--fast", "--max-steps", "20"];
  const job = { id, kind: "fix", userId: user.id, userEmail: user.email, name, fileCount, lines, issue, model, strategy, charged: cost, result: null,
    parent: parent?.id ?? null, root: parent ? parent.root || parent.id : id, feedback: null };
  fixes.set(id, job);
  metrics.fixesStarted += 1;
  spawnJob(job, args, async () => {
    clearTimeout(job.timer);
    try { job.result = JSON.parse(fs.readFileSync(result, "utf8")); } catch { job.result = null; }
    if (job.result) { metrics.fixesFinished += 1; metrics.fixSeconds += Number(job.result.seconds) || 0; } else metrics.fixesFailed += 1;
    const refunded = job.result ? 0 : await refund(id, job.charged); // stopped before working: give the credits back
    if (!job.result) job.error = job.timedOut ? "time_limit" : job.cancelled ? "cancelled" : job.error ?? null;
    saveFix(job);
    return { result: job.result, refunded, ...(job.timedOut ? { error: "time_limit" } : job.cancelled ? { error: "cancelled" } : {}) };
  });
  job.timer = setTimeout(() => { job.timedOut = true; job.proc?.kill(); }, FIX_TIME_LIMIT);
  saveFix(job);
  return { id, cost, credits: c.user?.credits, name, files: fileCount, lines, parent: job.parent, root: job.root };
}

async function startFix(req, body, user) {
  const issue = typeof body.issue === "string" ? body.issue.trim() : "";
  const model = String(body.model || "").trim();
  const strategy = body.strategy === "team" ? "team" : "solo";
  if (issue.length < 10 || issue.length > 8000) throw fail("issue_required", 400);
  if (!/^[A-Za-z0-9._:\/-]{3,120}$/.test(model)) throw fail("invalid_models", 400);
  const files = checkUpload(body.files);
  return launchFix(req, user, {
    name: cleanName(body.name), issue, prompt: issue, model, strategy, lines: pyLines(files), fileCount: files.length,
    prepare: (project) => {
      for (const f of files) {
        const dest = path.join(project, ...f.path.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, f.content, "utf8");
      }
    },
  });
}

/** The conversation so far, so a follow-up request is understood in context. */
function chainOf(job) {
  const chain = [];
  for (let j = job; j; j = j.parent ? fixes.get(j.parent) : null) chain.unshift(j);
  return chain;
}

/** A follow-up: the AI starts from the code as the previous answer left it. */
async function continueFix(req, parent, body, user) {
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const model = String(body.model || parent.model).trim();
  const strategy = body.strategy === "team" ? "team" : "solo";
  if (message.length < 3 || message.length > 8000) throw fail("issue_required", 400);
  if (!/^[A-Za-z0-9._:\/-]{3,120}$/.test(model)) throw fail("invalid_models", 400);
  if (parent.status !== "finished" || !parent.result) throw fail("not_ready", 409);
  const after = path.join(FIX_DIR, parent.id, "copy", "after");
  if (!fs.existsSync(after)) throw fail("not_found", 404);
  const earlier = chainOf(parent).slice(-3).map((j) => `- The user asked: ${j.issue}\n  You answered: ${j.result?.summary || "(no summary)"}`).join("\n");
  const prompt = `This is a follow-up in a conversation about this project.\n<earlier>\n${earlier}\n</earlier>\n` +
    `The code below already includes those changes.\n\nThe user's new request:\n${message}`;
  return launchFix(req, user, {
    name: parent.name, issue: message, prompt, model, strategy, lines: dirPyLines(after), fileCount: parent.fileCount, parent,
    prepare: (project) => fs.cpSync(after, project, { recursive: true }),
  });
}

/** For admins: how Fix my code is doing (volume, outcomes, speed, what people think). No code, no names. */
export function fixStats(all, now = Date.now()) {
  const day = 86_400_000;
  const done = all.filter((f) => f.status !== "running");
  const ok = done.filter((f) => f.result);
  const secs = ok.map((f) => Number(f.result.seconds)).filter((x) => x > 0).sort((a, b) => a - b);
  const pct = (q) => (secs.length ? secs[Math.min(secs.length - 1, Math.floor(q * secs.length))] : null);
  const count = (pred) => all.filter(pred).length;
  const reasons = {};
  for (const f of done.filter((x) => !x.result)) reasons[f.error || "error"] = (reasons[f.error || "error"] || 0) + 1;
  const models = {};
  for (const f of all) models[f.model] = (models[f.model] || 0) + 1;
  return {
    total: all.length, last24h: count((f) => now - (f.startedAt || 0) < day), last7d: count((f) => now - (f.startedAt || 0) < 7 * day),
    running: count((f) => f.status === "running"), followUps: count((f) => f.parent),
    finished: ok.length, changed: ok.filter((f) => f.result.files?.length).length,
    testsPassed: ok.filter((f) => f.result.has_tests && f.result.tests_pass).length,
    withoutTests: ok.filter((f) => f.result.has_tests === false).length,
    stopped: reasons, medianSeconds: pct(0.5), p90Seconds: pct(0.9),
    creditsCharged: ok.reduce((n, f) => n + (f.charged || 0), 0),
    thumbsUp: count((f) => f.feedback?.rating === "up"), thumbsDown: count((f) => f.feedback?.rating === "down"),
    models: Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([model, n]) => ({ model, n })),
  };
}

/** Removes every fix (and the uploaded code) of a deleted account. Running fixes are stopped first. */
function forgetFixes(user) {
  for (const f of [...fixes.values()].filter((j) => owns(user, j))) {
    f.proc?.kill();
    fs.rmSync(path.join(FIX_DIR, f.id), { recursive: true, force: true });
    fixes.delete(f.id);
  }
}

function recordFeedback(job, body) {
  const rating = body.rating === "up" || body.rating === "down" ? body.rating : null;
  if (!rating) throw fail("invalid_feedback", 400);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
  job.feedback = { rating, note, at: Date.now() };
  saveFix(job);
  fs.appendFileSync(path.join(FIX_DIR, "feedback.jsonl"), JSON.stringify({ id: job.id, userId: job.userId, model: job.model, ...job.feedback }) + "\n");
  return { ok: true, feedback: job.feedback };
}

const fixView = (f) => ({ id: f.id, status: f.status, name: f.name, fileCount: f.fileCount, lines: f.lines, issue: f.issue,
  model: f.model, strategy: f.strategy, startedAt: f.startedAt, result: f.result, charged: f.charged, parent: f.parent ?? null,
  root: f.root ?? f.id, feedback: f.feedback ?? null, error: f.error ?? null });

/** Old and new text of every changed file. With `whole`, across the whole conversation (first upload -> latest answer). */
function fixFiles(job, whole = false) {
  const chain = whole ? chainOf(job) : [job];
  const read = (id, side, rel) => {
    const base = path.join(FIX_DIR, id, "copy", side);
    const p = path.join(base, ...rel.split("/"));
    if (!p.startsWith(base + path.sep)) return null;
    try { return fs.readFileSync(p, "utf8"); } catch { return null; }
  };
  const names = [...new Set(chain.flatMap((j) => j.result?.files || []))].slice(0, 50);
  return names.map((rel) => ({ path: rel, before: read(chain[0].id, "before", rel), after: read(job.id, "after", rel) }))
    .filter((f) => f.before !== f.after);
}

function stream(req, res, run) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  const from = Number(req.headers["last-event-id"] || 0);
  for (const ev of run.events.slice(from)) res.write(`id: ${ev.i + 1}\ndata: ${JSON.stringify(ev)}\n\n`);
  // Stay subscribed until the final event is sent: the status changes a moment earlier, while refunds settle.
  if (run.ended || (run.status !== "running" && !run.proc)) return res.end();
  run.clients.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => { clearInterval(ping); run.clients.delete(res); });
}

// ------------------------------------------------------------------ routing
async function readBody(req, limit = 100_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("body too large"), { code: 413 });
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

export async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  res.on("finish", () => countRequest(res.statusCode));
  try {
    if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) return json(res, { error: "cross_origin" }, 403);
    const rule = process.env.BUGSMITH_RATE_LIMITS === "off" ? null : rateRule(req, p);
    if (rule) {
      const r = rateLimit(`${rule}:${clientIp(req)}`, RATE_RULES[rule]);
      if (!r.ok) { metrics.rateLimited += 1; return send(res, 429, { error: "too_many_requests", retryAfter: r.retryAfter }, undefined, { "Retry-After": String(r.retryAfter) }); }
    }
    if (p === "/api/metrics") {
      const token = process.env.BUGSMITH_METRICS_TOKEN;
      const ok = token ? req.headers.authorization === `Bearer ${token}` : isLoopback(req.socket.remoteAddress);
      return ok ? send(res, 200, metricsText(), "text/plain; version=0.0.4") : json(res, { error: "forbidden" }, 403);
    }
    if (p === "/api/pricing") return json(res, { perAttempt: { solo: COST_PER_ATTEMPT.solo, team: COST_PER_ATTEMPT.team }, sizeTiers: SIZE_TIERS });
    if (p === "/api/health") {
      const a = await analytics("/api/analytics/health");
      return json(res, { gateway: true, analytics: !!a, python: PYTHON, sources: sources().map((s) => s.name), mode: "live",
        sandbox: process.env.BUGSMITH_SANDBOX || "local" });
    }
    if (p === "/api/sources") return json(res, sources());
    if (p === "/api/overview") return json(res, overview(ROOT, sourceDir(url.searchParams.get("source"))));
    if (p === "/api/run") {
      const d = loadRunDetail(sourceDir(url.searchParams.get("source")), url.searchParams.get("config") || "", url.searchParams.get("task") || "");
      return d ? json(res, d) : json(res, { error: "run not found" }, 404);
    }
    if (p.startsWith("/api/analytics/")) {
      // A proxied request that reached a gateway (ANALYTICS_URL pointing at a gateway) must not loop.
      if (req.headers["x-bugsmith-hop"]) return json(res, { error: "this is the gateway, not the analytics service" }, 404);
      // Prefer the Spring Boot analytics service; compute locally when it isn't running.
      const remote = req.method === "GET" ? await analytics(p + url.search) : null;
      if (remote) return json(res, { ...remote, engine: "spring-boot" });
      const runs = loadRuns(sourceDir(url.searchParams.get("source"))).runs.map(publicRun);
      if (p === "/api/analytics/leaderboard") return json(res, { rows: summarize(runs), engine: "node" });
      if (p === "/api/analytics/compare") return json(res, compare(runs, url.searchParams.get("a"), url.searchParams.get("b")));
      if (p === "/api/analytics/tasks") return json(res, { rows: taskDifficulty(runs), engine: "node" });
      return json(res, { error: "unknown analytics endpoint" }, 404);
    }
    // Accounts, plans and admin live in Spring Boot. Charging and refunds are server-to-server only.
    if (p === "/api/billing/charge" || p.startsWith("/api/internal/")) return json(res, { error: "forbidden" }, 403);
    if (p.startsWith("/api/auth/") || p.startsWith("/api/billing/") || p.startsWith("/api/admin/")) {
      if (req.headers["x-bugsmith-hop"]) return json(res, { error: "this is the gateway, not the analytics service" }, 404);
      return forwardAuth(req, res, p + url.search);
    }
    // "Fix my code": signed-in users, and each job is visible only to the person who started it.
    if (p === "/api/fix" || p.startsWith("/api/fix/")) {
      const user = await currentUser(req);
      if (!user) return json(res, { error: "unauthorized" }, 401);
      if (p === "/api/fix" && req.method === "GET") {
        return json(res, { limits: FIX_LIMITS, fixes: [...fixes.values()].filter((f) => owns(user, f)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, 60).map(fixView) });
      }
      if (p === "/api/fix" && req.method === "POST") return json(res, await startFix(req, await readBody(req, 3 * 1024 * 1024), user));
      if (p === "/api/fix/stats" && req.method === "GET") {
        return user.role === "ADMIN" ? json(res, fixStats([...fixes.values()])) : json(res, { error: "forbidden" }, 403);
      }
      const m = p.match(/^\/api\/fix\/(fix_[A-Za-z0-9_]+)(\/events|\/files|\/continue|\/feedback|\/cancel)?$/);
      const job = m && fixes.get(m[1]);
      if (!job || !owns(user, job)) return json(res, { error: "not_found" }, 404);
      if (!m[2] && req.method === "GET") return json(res, fixView(job));
      if (m[2] === "/events") return stream(req, res, job);
      if (m[2] === "/files" && req.method === "GET") return json(res, { files: fixFiles(job, url.searchParams.get("whole") === "1") });
      if (m[2] === "/continue" && req.method === "POST") return json(res, await continueFix(req, job, await readBody(req, 20_000), user));
      if (m[2] === "/feedback" && req.method === "POST") return json(res, recordFeedback(job, await readBody(req, 5_000)));
      if (m[2] === "/cancel" && req.method === "POST") {
        if (job.status !== "running") return json(res, { error: "not_running" }, 409);
        job.cancelled = true;
        job.proc?.kill(); // the job ends without a result, so its credits are refunded
        return json(res, { ok: true });
      }
    }
    // Live runs spend the project's API key: signed-in users only.
    if (p === "/api/runs" || p.startsWith("/api/runs/")) {
      const user = await currentUser(req);
      if (!user) return json(res, { error: "unauthorized" }, 401);
      if (p === "/api/runs" && req.method === "GET") {
        return json(res, [...live.values()].map(({ id, status, total, done, startedAt, args, by }) => ({ id, status, total, done, startedAt, args, by })));
      }
      if (p === "/api/runs" && req.method === "POST") return json(res, { ...(await startRun(req, await readBody(req), user)), by: user.email });
      const m = p.match(/^\/api\/runs\/([A-Za-z0-9_]+)\/events$/);
      if (m) {
        const run = live.get(m[1]);
        return run ? stream(req, res, run) : json(res, { error: "run not found" }, 404);
      }
    }
    if (p.startsWith("/api/")) return json(res, { error: "not found" }, 404);
    return serveStatic(p, res, req);
  } catch (e) {
    return json(res, { error: e.message }, e.code && Number.isInteger(e.code) ? e.code : 500);
  }
}

// Compressed copies of the site's files, made once per file version.
const packed = new Map();
const COMPRESSIBLE = /\.(html|js|css|json|svg|map)$/;
function compressed(file, stat, encoding) {
  const key = `${file}:${stat.mtimeMs}:${encoding}`;
  if (!packed.has(key)) {
    const raw = fs.readFileSync(file);
    packed.set(key, encoding === "br"
      ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
      : zlib.gzipSync(raw, { level: 9 }));
    if (packed.size > 500) packed.delete(packed.keys().next().value);
  }
  return packed.get(key);
}

function serveStatic(p, res, req) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(p)));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return json(res, { error: "not found" }, 404);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html"); // SPA fallback
  if (!fs.existsSync(file)) return send(res, 503, "web/dist is missing: build the site first (cd web2 && npm install && npm run build)", "text/plain");
  const stat = fs.statSync(file);
  // Files in assets/ have a content hash in their name, so browsers may keep them for a year.
  const cache = file.startsWith(path.join(DIST, "assets") + path.sep) ? "public, max-age=31536000, immutable" : "no-cache";
  const accept = String(req?.headers["accept-encoding"] || "");
  const encoding = !COMPRESSIBLE.test(file) || stat.size < 1024 ? null : /\bbr\b/.test(accept) ? "br" : /\bgzip\b/.test(accept) ? "gzip" : null;
  const body = encoding ? compressed(file, stat, encoding) : fs.readFileSync(file);
  return send(res, 200, body, MIME[path.extname(file)] || "application/octet-stream",
    { "Cache-Control": cache, Vary: "Accept-Encoding", ...(encoding ? { "Content-Encoding": encoding } : {}) });
}

// ------------------------------------------------------------------ static export (GitHub Pages)
export function buildStatic(outDir = path.join(DIST, "data")) {
  fs.mkdirSync(path.join(outDir, "runs"), { recursive: true });
  const dir = sourceDir(DEFAULT_SOURCE);
  const ov = overview(ROOT, dir);
  fs.writeFileSync(path.join(outDir, "overview.json"), JSON.stringify(ov));
  let n = 0;
  for (const r of ov.runs) {
    const d = loadRunDetail(dir, r.config, r.task);
    if (!d) continue;
    fs.writeFileSync(path.join(outDir, "runs", `${safeName(r.config)}__${r.task}.json`), JSON.stringify(d));
    n += 1;
  }
  return { runs: n, out: outDir };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv[2] === "build-static") {
    const r = buildStatic(process.argv[3]);
    console.log(`Static data written: ${r.runs} runs -> ${r.out}`);
  } else {
    loadFixes();
    const pruned = pruneFixes();
    if (pruned) console.log(`Deleted ${pruned} fix(es) older than the retention period.`);
    setInterval(pruneFixes, 6 * 3600_000).unref();
    // Stop running AI jobs cleanly when the website is stopped.
    for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { for (const j of [...runs.values(), ...fixes.values()]) j.proc?.kill(); process.exit(0); });
    // If the port is taken by another program, try the next ones instead of failing.
    const server = http.createServer(handle);
    let port = PORT;
    server.on("error", (e) => {
      if (e.code === "EADDRINUSE" && port < PORT + 9) {
        console.log(`Port ${port} is used by another program, trying ${port + 1}...`);
        server.listen(++port, HOST);
      } else {
        console.error(`Could not start the web server: ${e.message}`);
        process.exit(1);
      }
    });
    server.on("listening", () => {
      const url = `http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${port}`;
      console.log(`Bugsmith web app: ${url}`);
      console.log(`Results: ${sources().map((s) => s.name).join(", ") || "(none yet)"} | analytics service: ${ANALYTICS_URL}`);
      if (process.argv.includes("--open")) openWhenReady(url);
    });
    server.listen(port, HOST);
  }
}

/** Opens the browser once accounts (Spring Boot) answer, so the first page shows sign-in right away. */
async function openWhenReady(url) {
  const started = Date.now();
  let told = false;
  // start_web.bat sets this only when it started Spring Boot; otherwise open at once
  const wait = process.env.BUGSMITH_WAIT_ANALYTICS ? 90_000 : 0;
  while (Date.now() - started < wait && !(await analytics("/api/analytics/health"))) {
    if (!told) { console.log("Waiting for the accounts service (Spring Boot) to start..."); told = true; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (told) console.log(`Ready after ${Math.round((Date.now() - started) / 1000)}s, opening the browser.`);
  const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(opener[0], opener[1], { stdio: "ignore", detached: true }).unref();
}
