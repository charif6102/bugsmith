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
// Accounts live in the Spring Boot service (Spring Security, BCrypt, H2). The gateway forwards the
// requests with their session cookie, so the browser only ever talks to one origin.
const attempts = new Map(); // ip -> timestamps of recent sign-in/sign-up attempts
export function rateLimited(ip, now = Date.now(), limit = 10, windowMs = 60_000) {
  const recent = (attempts.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 10_000) attempts.clear(); // bound memory under abuse
  return recent.length > limit;
}

async function forwardAuth(req, res, p) {
  if (req.method === "POST" && (p === "/api/auth/login" || p === "/api/auth/register")
      && rateLimited(req.socket.remoteAddress || "?")) return json(res, { error: "too_many_requests" }, 429);
  const body = ["POST", "PATCH", "PUT"].includes(req.method) ? JSON.stringify(await readBody(req, 10_000)) : undefined;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(ANALYTICS_URL + p, {
      method: req.method, body, signal: ctrl.signal, redirect: "manual",
      headers: { "Content-Type": "application/json", "x-bugsmith-hop": "1", ...(req.headers.cookie ? { Cookie: req.headers.cookie } : {}) },
    });
    const text = await r.text();
    const extra = {};
    const cookies = r.headers.getSetCookie?.() ?? [];
    if (cookies.length) extra["Set-Cookie"] = cookies;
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

// ---- "Fix my code": the AI works on a copy of a folder on this computer; the user then applies or discards
const FIX_DIR = path.join(ROOT, "fix_runs");
const FIX_IGNORE = new Set(["__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
  ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "fix_runs", "bugsmith_runs"]);
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export const fixRoots = () => (process.env.BUGSMITH_FIX_ROOTS || os.homedir()).split(path.delimiter).filter(Boolean).map(realOr);
const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!!rel && !rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Checks a project folder before any copy is made. Throws an error code the website translates. */
export function checkProject(dir, roots = fixRoots()) {
  if (typeof dir !== "string" || !dir.trim() || dir.length > 500 || !path.isAbsolute(dir.trim())) throw fail("folder_invalid", 400);
  let real;
  try { real = fs.realpathSync(dir.trim()); } catch { throw fail("folder_not_found", 400); }
  if (!fs.statSync(real).isDirectory()) throw fail("folder_not_found", 400);
  if (!roots.some((r) => inside(real, r))) throw fail("folder_not_allowed", 403);
  if (inside(real, FIX_DIR) || real === path.parse(real).root) throw fail("folder_not_allowed", 403);
  let files = 0, bytes = 0, python = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (FIX_IGNORE.has(e.name) || e.name.endsWith(".egg-info")) continue;
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        files += 1;
        bytes += fs.statSync(p).size;
        if (e.name.endsWith(".py")) python += 1;
        if (files > 3000 || bytes > 50 * 1024 * 1024) throw fail("project_too_large", 400);
      }
    }
  };
  walk(real);
  if (!python) throw fail("no_python_files", 400);
  return { path: real, files, bytes };
}

async function startFix(req, body, user) {
  const issue = typeof body.issue === "string" ? body.issue.trim() : "";
  const model = String(body.model || "").trim();
  const strategy = body.strategy === "team" ? "team" : "solo";
  if (issue.length < 10 || issue.length > 8000) throw fail("issue_required", 400);
  if (!/^[A-Za-z0-9._:\/-]{3,120}$/.test(model)) throw fail("invalid_models", 400);
  const project = checkProject(body.repo);
  if ([...fixes.values()].some((f) => f.userId === user.id && f.status === "running")) throw fail("fix_in_progress", 409);
  if ([...fixes.values()].filter((f) => f.status === "running").length >= 2) throw fail("server_busy", 429);
  const id = "fix_" + new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14) + "_" + Math.random().toString(36).slice(2, 6);
  const cost = isPaidModel(model) ? COST_PER_ATTEMPT[strategy] : 0;
  const c = await charge(req, { cost, kind: "FIX", description: `Fix my code: ${path.basename(project.path)}`, reference: id,
    team: strategy === "team", bugs: 1 });
  if (!c.ok) throw fail(c.error, c.status);
  const work = path.join(FIX_DIR, id);
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "issue.md"), issue, "utf8");
  const result = path.join(work, "result.json");
  const args = ["-m", "bugsmith", "fix", "--repo", project.path, "--issue", path.join(work, "issue.md"), "--model", model,
    "--strategy", strategy, "--workdir", path.join(work, "copy"), "--result-json", result, "--json-events", "--max-steps", "40"];
  const job = { id, kind: "fix", userId: user.id, repo: project.path, issue, model, strategy, charged: cost, result: null, applied: false };
  fixes.set(id, job);
  spawnJob(job, args, async () => {
    try { job.result = JSON.parse(fs.readFileSync(result, "utf8")); } catch { job.result = null; }
    const refunded = job.result ? 0 : await refund(id, job.charged); // crashed before working: give the credits back
    return { result: job.result, refunded };
  });
  return { id, cost, credits: c.user?.credits, project: { path: project.path, files: project.files } };
}

const fixView = (f) => ({ id: f.id, status: f.status, repo: f.repo, issue: f.issue, model: f.model, strategy: f.strategy,
  startedAt: f.startedAt, result: f.result, applied: f.applied, charged: f.charged });

/** Copies the fix into the real project (or undoes it) through `bugsmith apply`, which refuses edited files. */
function applyFix(job, revert) {
  return new Promise((resolve) => {
    const [cmd, ...pre] = /^py(\.exe)? -3$/i.test(PYTHON) ? PYTHON.split(" ") : [PYTHON];
    const args = [...pre, "-m", "bugsmith", "apply", "--workdir", path.join(FIX_DIR, job.id, "copy"), "--repo", job.repo];
    if (revert) args.push("--revert");
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let out = "";
    p.stdout.on("data", (c) => (out += c));
    p.on("close", () => {
      let r;
      try { r = JSON.parse(out.trim().split("\n").pop()); } catch { r = { ok: false, error: "apply_failed" }; }
      if (r.ok) job.applied = !revert;
      resolve(r);
    });
    p.on("error", () => resolve({ ok: false, error: "apply_failed" }));
  });
}

function stream(req, res, run) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  const from = Number(req.headers["last-event-id"] || 0);
  for (const ev of run.events.slice(from)) res.write(`id: ${ev.i + 1}\ndata: ${JSON.stringify(ev)}\n\n`);
  if (run.status !== "running") return res.end();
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
  try {
    if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) return json(res, { error: "cross_origin" }, 403);
    if (p === "/api/health") {
      const a = await analytics("/api/analytics/health");
      return json(res, { gateway: true, analytics: !!a, python: PYTHON, sources: sources().map((s) => s.name), mode: "live" });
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
        return json(res, { roots: fixRoots(), fixes: [...fixes.values()].filter((f) => f.userId === user.id).map(fixView).reverse().slice(0, 10) });
      }
      if (p === "/api/fix" && req.method === "POST") return json(res, await startFix(req, await readBody(req, 20_000), user));
      const m = p.match(/^\/api\/fix\/(fix_[A-Za-z0-9_]+)(\/events|\/apply|\/revert)?$/);
      const job = m && fixes.get(m[1]);
      if (!job || job.userId !== user.id) return json(res, { error: "not_found" }, 404);
      if (!m[2] && req.method === "GET") return json(res, fixView(job));
      if (m[2] === "/events") return stream(req, res, job);
      if ((m[2] === "/apply" || m[2] === "/revert") && req.method === "POST") {
        if (job.status !== "finished" || !job.result?.files?.length) return json(res, { error: "nothing_to_apply" }, 409);
        const r = await applyFix(job, m[2] === "/revert");
        return json(res, { ...r, applied: job.applied }, r.ok ? 200 : r.error === "changed_since" ? 409 : 500);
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
    return serveStatic(p, res);
  } catch (e) {
    return json(res, { error: e.message }, e.code && Number.isInteger(e.code) ? e.code : 500);
  }
}

function serveStatic(p, res) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(p)));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return json(res, { error: "not found" }, 404);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html"); // SPA fallback
  if (!fs.existsSync(file)) return send(res, 503, "web/dist is missing: build the site first (cd web2 && npm install && npm run build)", "text/plain");
  return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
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
      if (process.argv.includes("--open")) {
        const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
          : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
        spawn(opener[0], opener[1], { stdio: "ignore", detached: true }).unref();
      }
    });
    server.listen(port, HOST);
  }
}
