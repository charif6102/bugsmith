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
  const body = req.method === "POST" ? JSON.stringify(await readBody(req, 10_000)) : undefined;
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
const live = new Map(); // id -> { id, status, events: [], clients: Set, proc, args, startedAt }

function startRun(body, user) {
  const models = String(body.models || "").split(",").map((s) => s.trim()).filter(Boolean);
  const strategies = (Array.isArray(body.strategies) ? body.strategies : ["solo"]).filter((s) => ["solo", "team"].includes(s));
  const tasks = (Array.isArray(body.tasks) ? body.tasks : []).filter((t) => NAME.test(t));
  const ok = (m) => /^[A-Za-z0-9._:\/-]+$/.test(m);
  if (!models.length || !models.every(ok)) throw Object.assign(new Error("invalid_models"), { code: 400 });
  if (models.length > 4) throw Object.assign(new Error("invalid_models"), { code: 400 });
  if (!strategies.length) strategies.push("solo");
  if (![...live.values()].every((r) => r.status !== "running")) throw Object.assign(new Error("run_in_progress"), { code: 409 });
  const id = "web_" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const args = ["-m", "bugsmith", "bench", "--models", models.join(","), "--strategies", strategies.join(","),
    "--out", path.join("results", id), "--workers", String(Math.min(4, Math.max(1, Number(body.workers) || 2))),
    "--max-steps", String(Math.min(60, Math.max(5, Number(body.maxSteps) || 30))), "--json-events", "--quiet"];
  if (tasks.length) args.push("--tasks", tasks.join(","));
  // "py -3" (the Windows launcher) is a command plus an argument, not one program name
  const [cmd, ...pre] = /^py(\.exe)? -3$/i.test(PYTHON) ? PYTHON.split(" ") : [PYTHON];
  const proc = spawn(cmd, [...pre, ...args], { cwd: ROOT, env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } });
  const run = { id, status: "running", events: [], clients: new Set(), proc, args, startedAt: Date.now(),
    total: models.length * strategies.length * (tasks.length || 15), done: 0, stderr: "", by: user?.email ?? null };
  live.set(id, run);
  const push = (ev) => {
    ev.i = run.events.length;
    run.events.push(ev);
    if (ev.type === "done") run.done += 1;
    const line = `id: ${ev.i + 1}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const c of run.clients) c.write(line);
  };
  let buf = "";
  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith("@@EVENT ")) {
        try { push(JSON.parse(line.slice(8))); } catch { /* ignore malformed */ }
      } else if (line.startsWith("[nvidia]") || line.startsWith("[budget]") || line.startsWith("!!") || line.startsWith("[network]")) {
        push({ type: "note", text: line });
      }
    }
  });
  proc.stderr.on("data", (c) => { run.stderr = (run.stderr + c.toString("utf8")).slice(-4000); });
  proc.on("close", async (code) => {
    run.status = code === 0 ? "finished" : "failed";
    push({ type: "run_" + run.status, code, error: code === 0 ? "" : run.stderr.split("\n").filter(Boolean).slice(-3).join(" | ") });
    for (const c of run.clients) c.end();
    run.clients.clear();
    await analytics("/api/analytics/ingest", { method: "POST" }); // let Spring Boot pick up the new results
  });
  proc.on("error", (e) => {
    run.status = "failed";
    push({ type: "run_failed", error: `Could not start Python (${PYTHON}): ${e.message}` });
  });
  return { id, total: run.total };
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
    if (p.startsWith("/api/auth/")) {
      if (req.headers["x-bugsmith-hop"]) return json(res, { error: "this is the gateway, not the analytics service" }, 404);
      return forwardAuth(req, res, p);
    }
    // Live runs spend the project's API key: signed-in users only.
    if (p === "/api/runs" || p.startsWith("/api/runs/")) {
      const user = await currentUser(req);
      if (!user) return json(res, { error: "unauthorized" }, 401);
      if (p === "/api/runs" && req.method === "GET") {
        return json(res, [...live.values()].map(({ id, status, total, done, startedAt, args, by }) => ({ id, status, total, done, startedAt, args, by })));
      }
      if (p === "/api/runs" && req.method === "POST") return json(res, { ...startRun(await readBody(req), user), by: user.email });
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
