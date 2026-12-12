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
import { checkUpload, codeLines, fixCost, pyLines, runCost } from "../server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Two users (cookie s=ada / s=bob), each with credits; records charges and refunds. */
function fakeSpring(startCredits = { 1: 20, 2: 20 }) {
  const state = { credits: { ...startCredits }, charges: [], refunds: [] };
  const users = { ada: { id: 1, name: "Ada", email: "ada@example.com", role: "ADMIN" }, bob: { id: 2, name: "Bob", email: "bob@example.com", role: "USER" } };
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
      if (req.url === "/api/auth/export") return who ? j(200, { account: { email: who.email } }) : j(401, {});
      if (req.url === "/api/auth/delete") return !who ? j(401, {}) : b.password === "right password 1" ? j(200, { ok: true }) : j(403, { error: "wrong_password" });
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

/** A small buggy project as the browser uploads it, plus a solution/ folder the offline test model copies in. */
function sampleFiles() {
  const task = path.join(root, "benchmark", "tasks", "token_bucket");
  const out = [];
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "__pycache__") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, prefix + e.name + "/");
      else out.push({ path: prefix + e.name, content: fs.readFileSync(p, "utf8") });
    }
  };
  walk(path.join(task, "repo"), "");
  walk(path.join(task, "solution"), "solution/");
  return out;
}

test("cost: credits per attempt, free test models cost nothing", () => {
  assert.equal(runCost({ models: ["nim:auto"], strategies: ["solo"], tasks: ["a", "b"] }), 2);
  assert.equal(runCost({ models: ["nim:auto", "mock/oracle"], strategies: ["solo", "team"], tasks: ["a"] }), 4);
  assert.equal(runCost({ models: ["mock/oracle"], strategies: ["team"], tasks: [] }, 15), 0);
  assert.equal(runCost({ models: ["nim:auto"], strategies: ["solo"], tasks: [] }, 15), 15);
});

test("fix price grows with the size of the code", () => {
  const file = (n) => [{ path: "a.py", content: "x = 1\n\n".repeat(n) }, { path: "notes.txt", content: "a\n".repeat(5000) }];
  assert.equal(pyLines(file(13)), 13); // blank lines and non-code files do not count
  assert.equal(codeLines([{ path: "a.js", content: "a;\n\nb;\n" }, { path: "b.tsx", content: "c\n" }, { path: "c.css", content: "x\n" }]), 3);
  assert.equal(fixCost("nim:auto", "solo", pyLines(file(13))), 1);
  assert.equal(fixCost("nim:auto", "solo", pyLines(file(566))), 2);
  assert.equal(fixCost("nim:auto", "solo", 2500), 3);
  assert.equal(fixCost("nim:auto", "team", 566), 6);
  assert.equal(fixCost("nim:auto", "solo", 50000), 8);
  assert.equal(fixCost("ollama/qwen2.5-coder:7b", "team", 50000), 0);
});

test("uploads: safe relative paths, Python required, size limits", () => {
  const code = (files) => { try { checkUpload(files); return "ok"; } catch (e) { return e.message; } };
  assert.equal(code([{ path: "app/main.py", content: "print(1)\n" }]), "ok");
  assert.deepEqual(checkUpload([{ path: ".\\app\\main.py", content: "x" }]).map((f) => f.path), ["app/main.py"]);
  assert.equal(code([]), "no_files");
  assert.equal(code([{ path: "notes.txt", content: "hi" }]), "no_code_files");
  assert.equal(code([{ path: "src/app.ts", content: "export const x = 1;" }]), "ok");   // TypeScript projects too
  assert.equal(code([{ path: "index.js", content: "" }, { path: "package.json", content: "{}" }]), "ok");
  for (const bad of ["../evil.py", "/etc/passwd.py", "C:/x.py", "a//b.py", ".git/config.py", "venv/x.py", "a/./b.py"]) {
    assert.equal(code([{ path: bad, content: "x" }]), "file_invalid", bad);
  }
  assert.equal(code([{ path: "a.py", content: "x" }, { path: "A.py", content: "y" }]), "file_invalid"); // duplicates
  assert.equal(code([{ path: "a.py", content: "x".repeat(600 * 1024) }]), "file_too_large");
  assert.equal(code(Array.from({ length: 201 }, (_, i) => ({ path: `f${i}.py`, content: "" }))), "project_too_large");
  assert.equal(code([{ path: "a.py", content: 5 }]), "file_invalid");
});

test("fix my code: charges, fixes uploaded code, returns old and new files, private to its owner", async (t) => {
  const { server, state } = fakeSpring();
  server.listen(0);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}`,
    BUGSMITH_INTERNAL_TOKEN: "secret-token" });
  t.after(() => { proc.kill(); server.close(); });

  const files = sampleFiles();
  const original = files.find((f) => f.path === "throttle/bucket.py").content;
  assert.equal((await call(base, "/api/fix", { cookie: null, method: "POST", body: {} })).status, 401);
  const bad = await call(base, "/api/fix", { method: "POST", body: { files: [{ path: "../x.py", content: "" }], issue: "something is broken here", model: "mock/oracle" } });
  assert.equal(bad.status, 400);

  const r = await call(base, "/api/fix", { method: "POST", body: { name: "rate limiter", files, issue: "Bursts after a pause are far too large.", model: "mock/oracle" } });
  assert.equal(r.status, 200);
  const { id, cost, name } = await r.json();
  assert.equal(cost, 0); // the offline test model is free
  assert.equal(name, "rate limiter");
  const events = await waitFor(base, id);
  const end = events.at(-1);
  if (end.type !== "run_finished") console.error("FIX FAILED:", end.error);
  assert.equal(end.type, "run_finished");
  assert.ok(end.result.files.includes("throttle/bucket.py"), JSON.stringify(end.result.files));

  const changed = (await (await call(base, `/api/fix/${id}/files`)).json()).files;
  const bucket = changed.find((f) => f.path === "throttle/bucket.py");
  assert.equal(bucket.before, original);
  assert.notEqual(bucket.after, original);
  assert.match(bucket.after, /min\(/);

  assert.equal((await call(base, `/api/fix/${id}`, { cookie: "bob" })).status, 404); // other users cannot see it
  assert.equal((await call(base, `/api/fix/${id}/files`, { cookie: "bob" })).status, 404);
  const list = await (await call(base, "/api/fix")).json();
  assert.equal(list.fixes[0].id, id);
  assert.equal(list.fixes[0].name, "rate limiter");
  assert.equal((await (await call(base, "/api/fix", { cookie: "bob" })).json()).fixes.length, 0);
  assert.equal(state.charges.length, 1);

  // follow-up: starts from the fixed code, shows only its own change, and the whole conversation on request
  assert.equal((await call(base, `/api/fix/${id}/continue`, { cookie: "bob", method: "POST", body: { message: "also add a docstring" } })).status, 404);
  const next = await call(base, `/api/fix/${id}/continue`, { method: "POST", body: { message: "Thanks, now keep it as it is.", model: "mock/noop" } });
  assert.equal(next.status, 200);
  const child = await next.json();
  assert.equal(child.parent, id);
  assert.equal(child.root, id);
  assert.equal((await waitFor(base, child.id)).at(-1).type, "run_finished");
  const whole = (await (await call(base, `/api/fix/${child.id}/files?whole=1`)).json()).files;
  assert.deepEqual(whole.map((f) => f.path), ["throttle/bucket.py"]); // first upload -> latest answer
  assert.equal(whole[0].before, original);

  const fb = await call(base, `/api/fix/${child.id}/feedback`, { method: "POST", body: { rating: "up" } });
  assert.equal((await fb.json()).feedback.rating, "up");
  assert.equal((await call(base, `/api/fix/${child.id}/feedback`, { method: "POST", body: { rating: "great" } })).status, 400);

  // a restart of the website keeps the conversation
  proc.kill();
  const again = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}` });
  t.after(() => again.proc.kill());
  const kept = (await (await call(again.base, "/api/fix")).json()).fixes;
  assert.deepEqual(kept.filter((f) => [id, child.id].includes(f.id)).map((f) => f.status), ["finished", "finished"]);
  assert.equal(kept.find((f) => f.id === child.id).feedback.rating, "up");
});

test("credits: paid models are charged, too few credits or the wrong plan is refused", async (t) => {
  const { server, state } = fakeSpring({ 1: 1, 2: 20 });
  server.listen(0);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}` });
  t.after(() => { proc.kill(); server.close(); });

  const team = await call(base, "/api/fix", { cookie: "bob", method: "POST", body: { files: sampleFiles(), issue: "Bursts after a pause are too large.", model: "nim:auto", strategy: "team" } });
  assert.equal(team.status, 403);
  assert.equal((await team.json()).error, "plan_required");
  const runs = await call(base, "/api/runs", { method: "POST", body: { models: "nim:auto", tasks: ["token_bucket", "lru_cache_recency"] } });
  assert.equal(runs.status, 402);
  assert.equal((await runs.json()).error, "insufficient_credits");
  assert.equal(state.credits[1], 1); // nothing was taken
  const direct = await call(base, "/api/billing/charge", { method: "POST", body: { cost: -50 } });
  assert.equal(direct.status, 403); // the browser can never call charge or refund itself
});

test("deleting an account deletes the code that person uploaded; the export lists their fixes", async (t) => {
  const { server } = fakeSpring();
  server.listen(0);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}` });
  t.after(() => { proc.kill(); server.close(); });
  const r = await call(base, "/api/fix", { method: "POST", body: { name: "mine", files: [{ path: "a.py", content: "x = 1\n" }], issue: "Please look at this code.", model: "mock/noop" } });
  const { id } = await r.json();
  await waitFor(base, id);
  const exported = await (await call(base, "/api/auth/export")).json();
  assert.equal(exported.account.email, "ada@example.com");
  const mine = exported.fixes.find((f) => f.id === id);
  assert.deepEqual([mine.name, mine.request], ["mine", "Please look at this code."]);
  assert.equal((await (await call(base, "/api/auth/export", { cookie: "bob" })).json()).fixes.length, 0);

  assert.equal((await call(base, "/api/auth/delete", { method: "POST", body: { password: "wrong" } })).status, 403);
  assert.ok(fs.existsSync(path.join(root, "fix_runs", id)));           // nothing removed on a wrong password
  assert.equal((await call(base, "/api/auth/delete", { method: "POST", body: { password: "right password 1" } })).status, 200);
  assert.equal(fs.existsSync(path.join(root, "fix_runs", id)), false);
  assert.equal((await (await call(base, "/api/fix")).json()).fixes.length, 0);
});

test("a running fix can be stopped by its owner only, and its credits come back", async (t) => {
  const { server, state } = fakeSpring();
  server.listen(0);
  const { base, proc } = await startGateway({ ANALYTICS_URL: `http://127.0.0.1:${server.address().port}`,
    BUGSMITH_INTERNAL_TOKEN: "secret-token", BUGSMITH_MOCK_DELAY: "2" });
  t.after(() => { proc.kill(); server.close(); });
  const r = await call(base, "/api/fix", { method: "POST", body: { files: sampleFiles(), issue: "Bursts after a pause are too large.", model: "nim:auto" } });
  // nim:auto is a paid model: the fake gateway charges it, then we stop it before it can call the real API
  const { id, cost } = await r.json();
  assert.equal(cost, 1);
  assert.equal((await call(base, `/api/fix/${id}/cancel`, { cookie: "bob", method: "POST" })).status, 404);
  assert.equal((await call(base, `/api/fix/${id}/cancel`, { method: "POST" })).status, 200);
  const end = (await waitFor(base, id)).at(-1);
  assert.equal(end.type, "run_failed");
  assert.equal(end.error, "cancelled");
  assert.ok(state.refunds.some((x) => x.reference === id && x.amount === 1));
  const job = await (await call(base, `/api/fix/${id}`)).json();
  assert.equal(job.error, "cancelled");
  assert.equal((await call(base, `/api/fix/${id}/cancel`, { method: "POST" })).status, 409);
  // only admins see the statistics
  assert.equal((await call(base, "/api/fix/stats", { cookie: "bob" })).status, 403);
  const stats = await (await call(base, "/api/fix/stats")).json();
  assert.ok(stats.total >= 1);
  assert.ok(stats.stopped.cancelled >= 1);
});

