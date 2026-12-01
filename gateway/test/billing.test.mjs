// Credits and "Fix my code" through the gateway, against a stand-in for the Spring Boot service.
// Run with: node --test gateway/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkProject, runCost } from "../server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Two users (cookie s=ada / s=bob), each with credits; records charges and refunds. */
function fakeSpring(startCredits = { 1: 20, 2: 20 }) {
  const state = { credits: { ...startCredits }, charges: [], refunds: [] };
  const users = { ada: { id: 1, name: "Ada", email: "ada@example.com" }, bob: { id: 2, name: "Bob", email: "bob@example.com" } };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = (code, o) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      const who = users[/BUGSMITH_SESSION=(\w+)/.exec(req.headers.cookie || "")?.[1]];
      const b = body ? JSON.parse(body) : {};
      if (req.url === "/api/analytics/health") return j(200, { status: "ok" });
      if (req.url === "/api/auth/me") return who ? j(200, { user: { ...who, credits: state.credits[who.id] } }) : j(401, { error: "unauthorized" });
      if (req.url === "/api/billing/charge") {
        if (!who) return j(401, { error: "unauthorized" });
        if (b.team && who.id === 2) return j(403, { error: "plan_required" });
        if (b.cost > state.credits[who.id]) return j(402, { error: "insufficient_credits" });
        state.credits[who.id] -= b.cost;
        state.charges.push({ user: who.id, ...b });
        return j(200, { user: { ...who, credits: state.credits[who.id] } });
      }
      if (req.url === "/api/internal/refund") {
        if (req.headers["x-internal-token"] !== "secret-token") return j(403, { error: "forbidden" });
        state.refunds.push(b);
        return j(200, { refunded: b.amount });
      }
      if (req.url.startsWith("/api/billing/me")) return who ? j(200, { user: who }) : j(401, {});
      j(404, {});
    });
  });
  return { server, state };
}

async function startGateway(env) {
  const port = 20000 + Math.floor(Math.random() * 900);
  const proc = spawn(process.execPath, [path.join(root, "gateway", "server.mjs")], {
    env: { ...process.env, PORT: String(port), ...env }, stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { base, proc };
}

const call = (base, p, { cookie = "ada", method = "GET", body } = {}) => fetch(base + p, {
  method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `BUGSMITH_SESSION=${cookie}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

/** Waits for a fix job to finish by reading its live event stream. */
async function waitFor(base, id, cookie = "ada") {
  const r = await call(base, `/api/fix/${id}/events`, { cookie });
  const text = await r.text(); // the stream ends when the job ends
  return text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
}

/** A small buggy project, plus a solution/ folder the offline test model copies in. */
function sampleProject(rootDir) {
  const project = path.join(rootDir, "my project");
  const task = path.join(root, "benchmark", "tasks", "token_bucket");
  fs.cpSync(path.join(task, "repo"), project, { recursive: true });
  fs.cpSync(path.join(task, "solution"), path.join(project, "solution"), { recursive: true });
  return project;
}

test("cost: credits per attempt, free test models cost nothing", () => {
  assert.equal(runCost({ models: ["nim:auto"], strategies: ["solo"], tasks: ["a", "b"] }), 2);
  assert.equal(runCost({ models: ["nim:auto", "mock/oracle"], strategies: ["solo", "team"], tasks: ["a"] }), 4);
  assert.equal(runCost({ models: ["mock/oracle"], strategies: ["team"], tasks: [] }, 15), 0);
  assert.equal(runCost({ models: ["nim:auto"], strategies: ["solo"], tasks: [] }, 15), 15);
});

test("project folders: must exist, be allowed, hold Python and stay small", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bugsmith-roots-"));
  const allowed = path.join(tmp, "allowed"), outside = path.join(tmp, "outside");
  fs.mkdirSync(path.join(allowed, "app", "node_modules"), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(allowed, "app", "main.py"), "print(1)\n");
  fs.writeFileSync(path.join(allowed, "app", "node_modules", "huge.js"), "x".repeat(10));
  fs.writeFileSync(path.join(outside, "main.py"), "print(1)\n");
  fs.mkdirSync(path.join(allowed, "docs"));
  fs.writeFileSync(path.join(allowed, "docs", "readme.md"), "hi");
  const roots = [fs.realpathSync(allowed)];
  assert.equal(checkProject(path.join(allowed, "app"), roots).files, 1); // node_modules is skipped
  const code = (fn) => { try { fn(); return "ok"; } catch (e) { return e.message; } };
  assert.equal(code(() => checkProject(outside, roots)), "folder_not_allowed");
  assert.equal(code(() => checkProject(path.join(allowed, "missing"), roots)), "folder_not_found");
  assert.equal(code(() => checkProject("relative/path", roots)), "folder_invalid");
  assert.equal(code(() => checkProject(path.join(allowed, "docs"), roots)), "no_python_files");
  assert.equal(code(() => checkProject(path.join(allowed, "app", "..", "..", "outside"), roots)), "folder_not_allowed");
});

test("fix my code: charges, runs on a copy, applies, undoes, and is private to its owner", async (t) => {
  const { server, state } = fakeSpring();
  server.listen(0);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bugsmith-fix-")));
  const project = sampleProject(tmp);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}`, BUGSMITH_FIX_ROOTS: tmp,
    BUGSMITH_INTERNAL_TOKEN: "secret-token" });
  t.after(() => { proc.kill(); server.close(); });

  const original = fs.readFileSync(path.join(project, "throttle", "bucket.py"), "utf8");
  assert.equal((await call(base, "/api/fix", { cookie: null, method: "POST", body: {} })).status, 401);
  const bad = await call(base, "/api/fix", { method: "POST", body: { repo: os.homedir(), issue: "something is broken here", model: "mock/oracle" } });
  assert.equal(bad.status, 403); // outside the allowed folders

  const r = await call(base, "/api/fix", { method: "POST", body: { repo: project, issue: "Bursts after a pause are far too large.", model: "mock/oracle" } });
  assert.equal(r.status, 200);
  const { id, cost } = await r.json();
  assert.equal(cost, 0); // the offline test model is free
  const events = await waitFor(base, id);
  const end = events.at(-1);
  if (end.type !== "run_finished") console.error("FIX FAILED:", end.error);
  assert.equal(end.type, "run_finished");
  assert.ok(end.result.files.includes("throttle/bucket.py"), JSON.stringify(end.result.files));
  assert.match(end.result.patch, /bucket\.py/);
  assert.equal(fs.readFileSync(path.join(project, "throttle", "bucket.py"), "utf8"), original); // nothing touched yet

  assert.equal((await call(base, `/api/fix/${id}`, { cookie: "bob" })).status, 404); // other users cannot see it
  assert.equal((await call(base, `/api/fix/${id}/apply`, { cookie: "bob", method: "POST" })).status, 404);

  const applied = await (await call(base, `/api/fix/${id}/apply`, { method: "POST" })).json();
  assert.equal(applied.ok, true);
  assert.notEqual(fs.readFileSync(path.join(project, "throttle", "bucket.py"), "utf8"), original);
  const undone = await (await call(base, `/api/fix/${id}/revert`, { method: "POST" })).json();
  assert.equal(undone.ok, true);
  assert.equal(fs.readFileSync(path.join(project, "throttle", "bucket.py"), "utf8"), original);

  fs.appendFileSync(path.join(project, "throttle", "bucket.py"), "# my own edit\n");
  const conflict = await call(base, `/api/fix/${id}/apply`, { method: "POST" });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error, "changed_since");

  const list = await (await call(base, "/api/fix")).json();
  assert.equal(list.fixes[0].id, id);
  assert.equal((await (await call(base, "/api/fix", { cookie: "bob" })).json()).fixes.length, 0);
  assert.equal(state.charges.length, 1);
});

test("credits: paid models are charged, too few credits or the wrong plan is refused", async (t) => {
  const { server, state } = fakeSpring({ 1: 1, 2: 20 });
  server.listen(0);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bugsmith-credits-")));
  const project = sampleProject(tmp);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}`, BUGSMITH_FIX_ROOTS: tmp });
  t.after(() => { proc.kill(); server.close(); });

  const team = await call(base, "/api/fix", { cookie: "bob", method: "POST", body: { repo: project, issue: "Bursts after a pause are too large.", model: "nim:auto", strategy: "team" } });
  assert.equal(team.status, 403);
  assert.equal((await team.json()).error, "plan_required");
  const runs = await call(base, "/api/runs", { method: "POST", body: { models: "nim:auto", tasks: ["token_bucket", "lru_cache_recency"] } });
  assert.equal(runs.status, 402);
  assert.equal((await runs.json()).error, "insufficient_credits");
  assert.equal(state.credits[1], 1); // nothing was taken
  const direct = await call(base, "/api/billing/charge", { method: "POST", body: { cost: -50 } });
  assert.equal(direct.status, 403); // the browser can never call charge or refund itself
});
