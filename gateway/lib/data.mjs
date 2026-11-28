// Reads benchmark tasks and result folders from disk and shapes them for the web app.
// Shared by the live server and by `build-static` (which bakes the same JSON into web/dist/data).
import fs from "node:fs";
import path from "node:path";

const cut = (s, n) => {
  if (s == null) return "";
  s = typeof s === "string" ? s : JSON.stringify(s);
  return s.length > n ? s.slice(0, n) + ` … [${s.length - n} more chars]` : s;
};

export const safeName = (s) => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");

export function loadTasks(root) {
  const dir = path.join(root, "benchmark", "tasks");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap((id) => {
    const meta = path.join(dir, id, "task.json");
    if (!fs.existsSync(meta)) return [];
    const t = JSON.parse(fs.readFileSync(meta, "utf8"));
    const hidden = path.join(dir, id, "hidden_tests", "test_hidden.py");
    const hiddenCount = fs.existsSync(hidden)
      ? (fs.readFileSync(hidden, "utf8").match(/^\s+def test_/gm) || []).length : 0;
    return [{
      id: t.id, title: t.title, difficulty: t.difficulty, skills: t.skills || [], hiddenTests: hiddenCount,
      issue: fs.readFileSync(path.join(dir, id, "issue.md"), "utf8"),
    }];
  });
}

/** Every graded run in a results folder (results.json is the source of truth). */
export function loadRuns(resultsDir) {
  const file = path.join(resultsDir, "results.json");
  if (!fs.existsSync(file)) return { generated: null, runs: [] };
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const runs = (data.runs || []).filter((r) => r.outcome !== "api_error");
  return { generated: data.generated, runs };
}

export function publicRun(r) {
  return {
    config: r.config, model: r.model, strategy: r.strategy || "solo", task: r.task, difficulty: r.difficulty,
    resolved: !!r.resolved, outcome: r.outcome, hiddenPassed: r.hidden_tests_passed ?? 0,
    hiddenTotal: r.hidden_tests_total ?? 0, visiblePassed: !!r.visible_passed, selfAccepted: !!r.self_accepted,
    steps: r.steps, seconds: r.seconds, tokens: (r.prompt_tokens || 0) + (r.completion_tokens || 0),
    cost: r.cost || 0, summary: cut(r.summary, 600),
  };
}

/** Same metrics as bugsmith.evaluate.summarize (kept in sync by tests). */
export function summarize(runs) {
  const by = new Map();
  for (const r of runs) {
    if (!by.has(r.config)) by.set(r.config, []);
    by.get(r.config).push(r);
  }
  const out = [];
  for (const [config, rs] of by) {
    const solved = rs.filter((r) => r.resolved);
    const accepted = rs.filter((r) => r.selfAccepted);
    const hp = rs.reduce((a, r) => a + r.hiddenPassed, 0);
    const ht = rs.reduce((a, r) => a + r.hiddenTotal, 0) || 1;
    const byDiff = {};
    for (const d of ["medium", "hard"]) {
      const x = rs.filter((r) => r.difficulty === d);
      if (x.length) byDiff[d] = { resolved: x.filter((r) => r.resolved).length, total: x.length };
    }
    const outcomes = {};
    for (const r of rs) outcomes[r.outcome] = (outcomes[r.outcome] || 0) + 1;
    out.push({
      config, model: rs[0].model, strategy: rs[0].strategy, resolved: solved.length, total: rs.length,
      rate: Math.round((1000 * solved.length) / rs.length) / 10,
      hiddenRate: Math.round((1000 * hp) / ht) / 10,
      selfCheckPrecision: accepted.length ? Math.round((1000 * accepted.filter((r) => r.resolved).length) / accepted.length) / 10 : null,
      avgSteps: Math.round((10 * rs.reduce((a, r) => a + r.steps, 0)) / rs.length) / 10,
      avgSeconds: Math.round(rs.reduce((a, r) => a + r.seconds, 0) / rs.length),
      tokens: rs.reduce((a, r) => a + r.tokens, 0),
      cost: Math.round(rs.reduce((a, r) => a + r.cost, 0) * 10000) / 10000,
      byDifficulty: byDiff, outcomes,
    });
  }
  return out.sort((a, b) => b.rate - a.rate || b.hiddenRate - a.hiddenRate || a.avgSteps - b.avgSteps);
}

export function compare(runs, a, b) {
  const tasks = [...new Set(runs.map((r) => r.task))].sort();
  const pick = (c, t) => runs.find((r) => r.config === c && r.task === t) || null;
  const rows = tasks.map((t) => {
    const ra = pick(a, t), rb = pick(b, t);
    let winner = "tie";
    if (ra && rb) {
      const sa = (ra.resolved ? 1000 : 0) + ra.hiddenPassed, sb = (rb.resolved ? 1000 : 0) + rb.hiddenPassed;
      winner = sa > sb ? "a" : sb > sa ? "b" : "tie";
    } else if (ra || rb) winner = ra ? "a" : "b";
    return { task: t, a: ra, b: rb, winner };
  });
  const count = (w) => rows.filter((r) => r.winner === w).length;
  return { a, b, rows, wins: { a: count("a"), b: count("b"), tie: count("tie") }, engine: "node" };
}

export function taskDifficulty(runs) {
  const tasks = [...new Set(runs.map((r) => r.task))];
  return tasks.map((t) => {
    const rs = runs.filter((r) => r.task === t);
    return {
      task: t, difficulty: rs[0]?.difficulty, attempts: rs.length,
      solvedBy: rs.filter((r) => r.resolved).map((r) => r.config),
      solveRate: Math.round((1000 * rs.filter((r) => r.resolved).length) / rs.length) / 10,
      hiddenRate: Math.round((1000 * rs.reduce((a, r) => a + r.hiddenPassed, 0)) / (rs.reduce((a, r) => a + r.hiddenTotal, 0) || 1)) / 10,
    };
  }).sort((x, y) => x.solveRate - y.solveRate || x.hiddenRate - y.hiddenRate);
}

/** One run with its step-by-step trajectory, trimmed for the browser. */
export function loadRunDetail(resultsDir, config, task) {
  const file = path.join(resultsDir, "trajectories", `${safeName(config)}__${task}.json`);
  if (!fs.existsSync(file)) return null;
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    run: { ...publicRun(d), patch: cut(d.patch, 20000), hiddenOutput: d.resolved ? "" : cut(d.hidden_output, 3000),
           attempts: d.attempt_log || [] },
    steps: (d.trajectory || []).map((s) => ({
      attempt: s.attempt ?? 1, role: s.role || "solo", step: s.step, tool: s.tool || null,
      thought: cut(s.thought, 500), args: s.tool ? cut(s.args, 700) : "", output: cut(s.output, 900),
    })),
  };
}

export function overview(root, resultsDir) {
  const { generated, runs } = loadRuns(resultsDir);
  const pub = runs.map(publicRun);
  return { generated, summary: summarize(pub), runs: pub, tasks: loadTasks(root), difficulty: taskDifficulty(pub) };
}
