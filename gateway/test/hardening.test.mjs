// Production protections: rate limits, compression and caching, metrics, retention of uploaded code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fixStats, pruneFixes, rateLimit, RATE_RULES } from "../server.mjs";
import { recordSignup, signupAllowed } from "../lib/rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

async function startGateway(env = {}) {
  const port = 21000 + Math.floor(Math.random() * 900);
  const proc = spawn(process.execPath, [path.join(root, "gateway", "server.mjs")], {
    env: { ...process.env, PORT: String(port), ANALYTICS_URL: "http://127.0.0.1:1", ...env }, stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { base, proc };
}

test("rate limit: a window of one minute per key", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(rateLimit("k1", 3, t0 + i).ok, true);
  const over = rateLimit("k1", 3, t0 + 10);
  assert.equal(over.ok, false);
  assert.equal(over.retryAfter, 60);
  assert.equal(rateLimit("k2", 3, t0 + 10).ok, true);      // other callers are not affected
  assert.equal(rateLimit("k1", 3, t0 + 60_001).ok, true);  // a new minute starts afresh
  assert.ok(RATE_RULES.fix < RATE_RULES.api);
});

test("starting fixes is rate limited per address, with Retry-After", async (t) => {
  const { base, proc } = await startGateway();
  t.after(() => proc.kill());
  let last;
  for (let i = 0; i <= RATE_RULES.fix; i++) last = await fetch(base + "/api/fix", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(last.status, 429);
  assert.equal((await last.json()).error, "too_many_requests");
  assert.ok(Number(last.headers.get("retry-after")) > 0);
});

test("site files: compressed, and hashed assets cached for a year", async (t) => {
  const dist = path.join(root, "web2", "dist");
  const assets = fs.existsSync(path.join(dist, "assets")) ? fs.readdirSync(path.join(dist, "assets")).filter((f) => f.endsWith(".js")) : [];
  if (!assets.length) return t.skip("the site is not built");
  const { base, proc } = await startGateway();
  t.after(() => proc.kill());
  const js = await fetch(`${base}/assets/${assets[0]}`, { headers: { "Accept-Encoding": "br, gzip" } });
  assert.equal(js.headers.get("content-encoding"), "br");
  assert.match(js.headers.get("cache-control"), /immutable/);
  const raw = fs.readFileSync(path.join(dist, "assets", assets[0]));
  const body = Buffer.from(await js.arrayBuffer());
  // fetch decodes it for us; compare with the file on disk
  assert.equal(body.length, raw.length);
  const html = await fetch(`${base}/`, { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(html.headers.get("cache-control"), "no-cache");
  assert.ok(html.headers.get("content-security-policy"));
  assert.ok(zlib.gzipSync(raw).length < raw.length);
});

test("metrics: Prometheus text for local callers, refused with a wrong token", async (t) => {
  const { base, proc } = await startGateway();
  t.after(() => proc.kill());
  const m = await fetch(base + "/api/metrics");
  assert.equal(m.status, 200);
  const text = await m.text();
  assert.match(text, /bugsmith_fixes_started_total 0/);
  assert.match(text, /bugsmith_http_requests_total\{code="200"\}/);
  const locked = await startGateway({ BUGSMITH_METRICS_TOKEN: "s3cret" });
  t.after(() => locked.proc.kill());
  assert.equal((await fetch(locked.base + "/api/metrics")).status, 403);
  assert.equal((await fetch(locked.base + "/api/metrics", { headers: { Authorization: "Bearer s3cret" } })).status, 200);
});

test("retention: old uploaded code is deleted, recent code is kept", () => {
  const dir = path.join(root, "fix_runs");
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, "fix_19990101000000_test");
  const fresh = path.join(dir, "fix_29990101000000_test");
  for (const d of [old, fresh]) fs.mkdirSync(path.join(d, "project"), { recursive: true });
  const longAgo = new Date(Date.now() - 90 * 86_400_000);
  fs.utimesSync(old, longAgo, longAgo);
  pruneFixes(30);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
  fs.rmSync(fresh, { recursive: true, force: true });
});

test("the site's built-in price table matches the server's", async () => {
  const { SIZE_TIERS } = await import("../server.mjs");
  const ts = fs.readFileSync(path.join(root, "web2", "src", "lib", "pricing.ts"), "utf8");
  const site = [...ts.matchAll(/\{ upTo: (null|\d+), units: (\d+) \}/g)].map((m) => ({ upTo: m[1] === "null" ? null : Number(m[1]), units: Number(m[2]) }));
  assert.deepEqual(site, SIZE_TIERS);
});

test("HSTS only when the site says it is served over HTTPS", async (t) => {
  const plain = await startGateway();
  const https = await startGateway({ BUGSMITH_HSTS: "1" });
  t.after(() => { plain.proc.kill(); https.proc.kill(); });
  assert.equal((await fetch(plain.base + "/api/health")).headers.get("strict-transport-security"), null);
  assert.match((await fetch(https.base + "/api/health")).headers.get("strict-transport-security"), /max-age=31536000/);
});

test("admin statistics summarise outcomes, speed and feedback", () => {
  const now = Date.now();
  const r = (o) => ({ files: ["a.py"], has_tests: true, tests_pass: true, seconds: 30, ...o });
  const stats = fixStats([
    { status: "finished", startedAt: now - 1000, model: "nim:auto", charged: 1, result: r({}), feedback: { rating: "up" } },
    { status: "finished", startedAt: now - 2000, model: "nim:auto", charged: 2, result: r({ seconds: 90, has_tests: false }), parent: "x" },
    { status: "finished", startedAt: now - 3 * 86_400_000, model: "ollama/q", charged: 0, result: r({ files: [], seconds: 10 }), feedback: { rating: "down" } },
    { status: "failed", startedAt: now - 9 * 86_400_000, model: "nim:auto", charged: 1, result: null, error: "time_limit" },
    { status: "running", startedAt: now, model: "nim:auto", charged: 1, result: null },
  ], now);
  assert.equal(stats.total, 5);
  assert.equal(stats.last24h, 3);
  assert.equal(stats.last7d, 4);
  assert.equal(stats.finished, 3);
  assert.equal(stats.changed, 2);
  assert.equal(stats.testsPassed, 2);
  assert.equal(stats.withoutTests, 1);
  assert.deepEqual(stats.stopped, { time_limit: 1 });
  assert.equal(stats.medianSeconds, 30);
  assert.equal(stats.creditsCharged, 3);          // refunded (failed) fixes are not counted
  assert.equal(stats.thumbsUp, 1);
  assert.equal(stats.thumbsDown, 1);
  assert.equal(stats.followUps, 1);
  assert.deepEqual(stats.models[0], { model: "nim:auto", n: 4 });
});

test("large JSON answers are compressed for browsers that accept it", async (t) => {
  const { base, proc } = await startGateway();
  t.after(() => proc.kill());
  const zipped = await fetch(base + "/api/overview", { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(zipped.headers.get("content-encoding"), "gzip");
  const data = await zipped.json();                       // fetch unzips it
  assert.ok(Array.isArray(data.runs));
  const plain = await new Promise((resolve) => {          // a client that does not accept gzip gets plain JSON
    import("node:http").then(({ default: http }) => http.get(base + "/api/overview", { headers: { "Accept-Encoding": "identity" } },
      (res) => { res.resume(); resolve(res.headers["content-encoding"] ?? "none"); }));
  });
  assert.equal(plain, "none");
});

test("new accounts are capped per address and per day (free credits cannot be farmed)", () => {
  const day1 = Date.UTC(2026, 11, 12, 10), day2 = day1 + 86_400_000;
  for (let i = 0; i < 3; i++) { assert.equal(signupAllowed("1.2.3.4", 3, day1), true); recordSignup("1.2.3.4", day1); }
  assert.equal(signupAllowed("1.2.3.4", 3, day1), false);
  assert.equal(signupAllowed("5.6.7.8", 3, day1), true);     // other addresses are not affected
  assert.equal(signupAllowed("1.2.3.4", 3, day2), true);     // a new day starts afresh
});

