// Run with: node --test gateway/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compare, loadRuns, publicRun, safeName, summarize, taskDifficulty } from "../lib/data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function fixture(runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugsmith-"));
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify({ generated: "now", runs }));
  return dir;
}
const raw = (config, task, resolved, passed, total, extra = {}) => ({
  config, model: config, strategy: config.includes("team") ? "team" : "solo", task, difficulty: "hard", resolved,
  outcome: resolved ? "resolved" : "partial_fix", hidden_tests_passed: passed, hidden_tests_total: total,
  visible_passed: true, self_accepted: true, steps: 10, seconds: 60, prompt_tokens: 100, completion_tokens: 20, cost: 0, ...extra,
});

test("api_error runs are never counted against a model", () => {
  const dir = fixture([raw("A", "t1", true, 5, 5), raw("A", "t2", false, 0, 5, { outcome: "api_error" })]);
  const runs = loadRuns(dir).runs.map(publicRun);
  assert.equal(runs.length, 1);
  assert.equal(summarize(runs)[0].rate, 100);
});

test("summary matches the Python benchmark's own numbers", () => {
  const file = path.join(root, "results", "nvidia", "results.json");
  if (!fs.existsSync(file)) return;
  const py = JSON.parse(fs.readFileSync(file, "utf8")).summary;
  const node = summarize(loadRuns(path.dirname(file)).runs.map(publicRun));
  for (const p of py) {
    const n = node.find((x) => x.config === p.config);
    if (!n) continue;
    assert.equal(n.resolved, p.resolved, p.config);
    assert.equal(n.rate, p.rate, p.config);
    assert.equal(n.hiddenRate, p.hidden_test_rate, p.config);
    assert.equal(n.selfCheckPrecision, p.self_check_precision, p.config);
    assert.equal(n.tokens, p.total_tokens, p.config);
  }
});

test("compare scores a fix above any partial result", () => {
  const runs = [raw("A", "t1", true, 4, 5), raw("B", "t1", false, 5, 5), raw("A", "t2", false, 2, 5), raw("B", "t2", false, 3, 5)].map(publicRun);
  const c = compare(runs, "A", "B");
  assert.deepEqual(c.wins, { a: 1, b: 1, tie: 0 });
  assert.equal(taskDifficulty(runs)[0].task, "t2");
});

test("safeName matches the trajectory file names Python writes", () => {
  assert.equal(safeName("nim:nvidia/nemotron [team]"), "nim_nvidia_nemotron_team");
});

test("server: health, overview, path traversal and cross-origin guard", async (t) => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.execPath, [path.join(root, "gateway", "server.mjs")], {
    env: { ...process.env, PORT: String(port), ANALYTICS_URL: "http://127.0.0.1:1" }, stdio: "ignore",
  });
  t.after(() => proc.kill());
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  const h = await (await fetch(base + "/api/health")).json();
  assert.equal(h.gateway, true);
  assert.equal(h.analytics, false);
  assert.equal((await fetch(base + "/api/overview?source=../../etc")).status, 400);
  const lb = await (await fetch(base + "/api/analytics/leaderboard")).json();
  assert.equal(lb.engine, "node"); // analytics service is down, so the gateway answers itself
  const trav = await fetch(base + "/..%2f..%2fbugsmith.env");
  assert.notEqual(await trav.text().then((s) => s.includes("nvapi")), true);
  const x = await fetch(base + "/api/runs", { method: "POST", headers: { Origin: "http://evil.example" }, body: "{}" });
  assert.equal(x.status, 403);
});
