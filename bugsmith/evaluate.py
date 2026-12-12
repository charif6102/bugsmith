"""Benchmark harness: run strategies x models on every task, grade with hidden tests, report.

Grading is strict and tamper-proof:
  * the agent works on a throw-away copy of the repo;
  * before grading, the original visible tests are restored (any edits are discarded);
  * hidden tests the agent never saw are dropped in and must pass, along with the visible ones.
"""

from __future__ import annotations

import difflib
import json
import re
import shutil
import statistics
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from collections.abc import Callable

from .llm import ScriptedClient
from .strategies import SolveConfig, SolveResult, Solver
from .tools import Workspace, run_unittest, source_files

BENCHMARK_DIR = Path(__file__).resolve().parent.parent / "benchmark" / "tasks"
_print_lock = threading.Lock()
_quota_stop = threading.Event()  # set when the API quota is gone: remaining jobs are skipped


def say(msg: str) -> None:
    with _print_lock:
        print(msg, flush=True)


@dataclass
class Task:
    id: str
    title: str
    difficulty: str
    skills: list[str]
    path: Path

    @property
    def repo(self) -> Path:
        return self.path / "repo"

    @property
    def issue(self) -> str:
        return (self.path / "issue.md").read_text(encoding="utf-8")

    @property
    def hidden_test_count(self) -> int:
        return sum(len(re.findall(r"^\s+def test_", f.read_text(encoding="utf-8"), re.M))
                   for f in (self.path / "hidden_tests").glob("test*.py"))


def load_tasks(task_ids: list[str] | None = None, root: Path = BENCHMARK_DIR,
               difficulty: str | None = None) -> list[Task]:
    tasks = []
    for d in sorted(p for p in root.iterdir() if (p / "task.json").exists()):
        meta = json.loads((d / "task.json").read_text(encoding="utf-8"))
        if task_ids and meta["id"] not in task_ids:
            continue
        if difficulty and meta["difficulty"] != difficulty:
            continue
        tasks.append(Task(meta["id"], meta["title"], meta["difficulty"], meta.get("skills", []), d))
    if task_ids:
        missing = set(task_ids) - {t.id for t in tasks}
        if missing:
            raise SystemExit(f"Unknown task id(s): {', '.join(sorted(missing))}")
    return tasks


def copy_repo(src: Path, dest: Path) -> Path:
    shutil.copytree(src, dest, ignore=shutil.ignore_patterns("__pycache__", ".git"))
    return dest


def reset_repo(src: Path, ws: Path) -> None:
    """Restore ``ws`` to the original contents of ``src`` (used between attempts)."""
    for p in list(ws.iterdir()):
        if p.is_dir():
            shutil.rmtree(p)
        else:
            p.unlink()
    shutil.copytree(src, ws, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__", ".git"))


def parse_unittest_counts(output: str, expected: int) -> int:
    """Number of passing tests from unittest output (0 if the module failed to import)."""
    m = re.search(r"Ran (\d+) tests?", output)
    ran = int(m.group(1)) if m else 0
    if ran != expected:
        return 0 if ran < expected else max(0, expected)
    bad = sum(int(x) for x in re.findall(r"(?:failures|errors)=(\d+)", output))
    return max(0, ran - bad)


def grade(task: Task, ws: Path) -> dict[str, Any]:
    """Restore the original tests, add the hidden ones, and run everything."""
    shutil.rmtree(ws / "tests", ignore_errors=True)
    shutil.copytree(task.repo / "tests", ws / "tests")
    hidden = ws / "_hidden"
    shutil.rmtree(hidden, ignore_errors=True)
    shutil.copytree(task.path / "hidden_tests", hidden)
    (hidden / "__init__.py").touch()
    visible_ok, _ = run_unittest(ws, "tests")
    hidden_ok, hidden_out = run_unittest(ws, "_hidden")
    shutil.rmtree(hidden, ignore_errors=True)
    total = task.hidden_test_count
    passed = total if hidden_ok else parse_unittest_counts(hidden_out, total)
    return {"resolved": visible_ok and hidden_ok, "visible_passed": visible_ok,
            "hidden_passed": hidden_ok, "hidden_tests_passed": passed, "hidden_tests_total": total,
            "hidden_output": hidden_out[-3000:]}


_baseline_cache: dict[str, int] = {}
_baseline_locks: dict[str, threading.Lock] = {}
_baseline_guard = threading.Lock()


def baseline_hidden(task: Task) -> int:
    """How many hidden tests the *unmodified* buggy code already passes (computed once, thread-safe)."""
    with _baseline_guard:
        lock = _baseline_locks.setdefault(task.id, threading.Lock())
    with lock:
        if task.id not in _baseline_cache:
            with tempfile.TemporaryDirectory(prefix="bugsmith_base_", ignore_cleanup_errors=True) as tmp:
                ws = copy_repo(task.repo, Path(tmp) / task.id)
                _baseline_cache[task.id] = grade(task, ws)["hidden_tests_passed"]
    return _baseline_cache[task.id]


def make_patch(original: Path, ws: Path) -> str:
    """Unified diff between the original repo and the agent's version (source files only)."""
    chunks = []
    paths = {p.relative_to(ws) for p in source_files(ws)} | {p.relative_to(original) for p in source_files(original)}
    for rel in sorted(paths):
        old, new = original / rel, ws / rel
        a = old.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True) if old.exists() else []
        b = new.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True) if new.exists() else []
        chunks.extend(difflib.unified_diff(a, b, f"a/{rel.as_posix()}", f"b/{rel.as_posix()}"))
    return "".join(chunks)


INFRA_MARKERS = ("LLM error", "quota exhausted", "RemoteDisconnected", "Connection", "timed out",
                 "Request failed after", "HTTP 5", "HTTP 429")


def is_infra_failure(row: dict[str, Any]) -> bool:
    """The run was cut off by the API/network (not by the model's own decisions)."""
    err = row.get("error") or ""
    return bool(err) and not row.get("resolved") and any(m in err for m in INFRA_MARKERS)


def classify_failure(row: dict[str, Any], baseline: int) -> str:
    if row["resolved"]:
        return "resolved"
    if is_infra_failure(row):
        return "api_error"  # not counted against the model; --resume runs it again
    if not row["patch"]:
        return "api_error" if row["error"] else "no_change"
    if not row["visible_passed"]:
        return "broke_existing_tests"
    if row["hidden_tests_passed"] > baseline:
        return "partial_fix"
    return "wrong_fix"


# ---------------------------------------------------------------- clients
def oracle_script(task: Task) -> list[tuple[str, dict[str, Any]]]:
    """A 'perfect agent' that writes the reference solution. Used to test the harness."""
    steps: list[tuple[str, dict[str, Any]]] = [("list_files", {})]
    sol = task.path / "solution"
    for f in sorted(p for p in sol.rglob("*") if p.is_file() and "__pycache__" not in p.parts):
        steps.append(("write_file", {"path": f.relative_to(sol).as_posix(),
                                     "content": f.read_text(encoding="utf-8")}))
    steps += [("run_tests", {}), ("finish", {"summary": "Applied reference solution."})]
    return steps


NOOP = [("list_files", {}), ("finish", {"summary": "No change."})]
MOCK_MODELS = ("mock/oracle", "mock/noop", "mock/flaky")


class ClientFactory:
    """Builds one client per agent role. ``role_models`` can override the model for a role,
    e.g. a cheap coder with a strong reviewer."""

    def __init__(self, model: str, task: Task, role_models: dict[str, str] | None = None, **client_kwargs: Any):
        self.model = model
        self.task = task
        self.role_models = role_models or {}
        self.client_kwargs = client_kwargs
        self.agents_made = 0

    def __call__(self, role: str):
        model = self.role_models.get(role, self.model)
        if model.startswith("mock/"):
            return self._mock(model, role)
        from .llm import make_llm
        return make_llm(model, **self.client_kwargs)

    def _mock(self, model: str, role: str):
        if role == "planner":
            return ScriptedClient([("list_files", {}), ("submit_plan", {"plan": "Apply the fix."})])
        if role == "reviewer":
            return ScriptedClient([("run_tests", {}), ("submit_review", {"verdict": "approve", "feedback": "ok"})])
        if role == "coach":
            return ScriptedClient([])
        self.agents_made += 1
        if model == "mock/oracle" or (model == "mock/flaky" and self.agents_made > 1):
            return ScriptedClient(oracle_script(self.task))
        if model in ("mock/noop", "mock/flaky"):
            return ScriptedClient(NOOP)
        raise ValueError(f"unknown mock model {model!r}; choose from {MOCK_MODELS}")


# ---------------------------------------------------------------- main loop
@dataclass
class RunSpec:
    model: str
    strategy: str = "solo"
    attempts: int = 1
    role_models: dict[str, str] = field(default_factory=dict)

    @property
    def label(self) -> str:
        extra = [self.strategy] if self.strategy != "solo" else []
        if self.attempts > 1:
            extra.append(f"x{self.attempts}")
        extra += [f"{r}={m}" for r, m in sorted(self.role_models.items())]
        return self.model + (f" [{' '.join(extra)}]" if extra else "")


def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_")


def run_one(spec: RunSpec, task: Task, cfg: SolveConfig, out_dir: Path,
            on_event: Callable[[str, dict[str, Any]], None] | None = None,
            factory: Callable[..., Any] = ClientFactory) -> dict[str, Any]:
    job = f"{spec.label} | {task.id}"
    if _quota_stop.is_set():
        return None
    emit = (lambda e: on_event(job, e)) if on_event else None
    say(f"=== {job} ({task.difficulty}) ===")
    t0 = time.time()
    with tempfile.TemporaryDirectory(prefix="bugsmith_", ignore_cleanup_errors=True) as tmp:
        ws_path = copy_repo(task.repo, Path(tmp) / task.id)
        ws = Workspace(ws_path)
        try:
            solver = Solver(factory(spec.model, task, spec.role_models), cfg, on_event=emit,
                            log_prefix=f"[{task.id}] ")
            result = solver.solve(ws, task.issue, reset=lambda: reset_repo(task.repo, ws_path),
                                  diff_fn=lambda: make_patch(task.repo, ws_path))
        except Exception as e:  # e.g. missing API key
            result = SolveResult(error=f"{type(e).__name__}: {e}")
        patch = make_patch(task.repo, ws_path)
        g = grade(task, ws_path)
    row = {"config": spec.label, "model": spec.model, "strategy": spec.strategy, "attempts": spec.attempts,
           "task": task.id, "difficulty": task.difficulty, **g,
           "finished": result.finished, "self_accepted": result.accepted,
           "attempts_used": result.attempts_used, "chosen_attempt": result.chosen_attempt,
           "steps": result.steps, "seconds": round(time.time() - t0, 1),
           "prompt_tokens": result.prompt_tokens, "completion_tokens": result.completion_tokens,
           "cost": round(result.cost, 6), "files_changed": result.files_changed,
           "summary": result.summary, "error": result.error, "patch": patch, "attempt_log": result.attempts}
    row["outcome"] = classify_failure(row, baseline_hidden(task))
    if "quota exhausted" in (result.error or "") and row["outcome"] != "resolved":
        _quota_stop.set()
        say(f"!! {result.error}\n!! Stopping: the remaining tasks are skipped. Run again later; finished tasks are kept (--resume).")
        return None  # not saved, so --resume will redo it
    traj_dir = out_dir / "trajectories"
    traj_dir.mkdir(parents=True, exist_ok=True)
    with open(traj_dir / f"{_safe(spec.label)}__{task.id}.json", "w", encoding="utf-8") as f:
        json.dump({**row, "trajectory": result.trajectory}, f, indent=2)
    mark = "RESOLVED" if g["resolved"] else row["outcome"].upper()
    say(f"--> {job}: {mark}  (hidden {g['hidden_tests_passed']}/{g['hidden_tests_total']}, "
        f"steps={result.steps}, ${result.cost:.4f}, {row['seconds']}s)" + (f"  error: {result.error}" if result.error else ""))
    if emit:
        emit({"type": "done", "row": {k: v for k, v in row.items() if k not in ("patch", "hidden_output")}})
    return row


def run_benchmark(specs: list[RunSpec], tasks: list[Task], out_dir: Path, cfg: SolveConfig,
                  workers: int = 1, resume: bool = False,
                  on_event: Callable[[str, dict[str, Any]], None] | None = None,
                  factory: Callable[..., Any] = ClientFactory) -> list[dict[str, Any]]:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "config.json").write_text(json.dumps({
        "specs": [s.__dict__ | {"label": s.label} for s in specs], "tasks": [t.id for t in tasks],
        "solve_config": cfg.__dict__, "started": time.strftime("%Y-%m-%d %H:%M:%S")}, indent=2), encoding="utf-8")
    jobs, rows = [], []
    for spec in specs:
        for task in tasks:
            traj = out_dir / "trajectories" / f"{_safe(spec.label)}__{task.id}.json"
            if resume and traj.exists():
                data = json.loads(traj.read_text(encoding="utf-8"))
                if data.get("outcome") != "api_error" and not is_infra_failure(data):
                    data.pop("trajectory", None)
                    rows.append(data)
                    say(f"(resume) skipping {spec.label} | {task.id}: {data.get('outcome')}")
                    continue
            jobs.append((spec, task))
    _quota_stop.clear()
    if workers <= 1:
        rows += [run_one(s, t, cfg, out_dir, on_event, factory) for s, t in jobs]
    else:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(run_one, s, t, cfg, out_dir, on_event, factory) for s, t in jobs]
            for fut in as_completed(futures):
                rows.append(fut.result())
    rows = [r for r in rows if r is not None]
    if _quota_stop.is_set():
        say("\n!! The run stopped early because the API quota is used up. "
            "Re-run the same command later: completed tasks are kept and only the rest run.")
    order = {(s.label, t.id): i for i, (s, t) in enumerate((s, t) for s in specs for t in tasks)}
    rows.sort(key=lambda r: order.get((r["config"], r["task"]), 1 << 30))
    write_reports(rows, out_dir)
    return rows


# ---------------------------------------------------------------- reporting
def summarize(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for config in dict.fromkeys(r["config"] for r in rows):
        mr = [r for r in rows if r["config"] == config]
        solved = [r for r in mr if r["resolved"]]
        hp = sum(r.get("hidden_tests_passed", 0) for r in mr)
        ht = sum(r.get("hidden_tests_total", 0) for r in mr) or 1
        accepted = [r for r in mr if r.get("self_accepted")]
        out.append({
            "config": config, "model": mr[0]["model"], "strategy": mr[0].get("strategy", "solo"),
            "resolved": len(solved), "total": len(mr),
            "rate": round(100 * len(solved) / len(mr), 1) if mr else 0.0,
            "hidden_test_rate": round(100 * hp / ht, 1),
            "by_difficulty": {d: f"{sum(r['resolved'] for r in mr if r['difficulty'] == d)}/"
                                 f"{sum(1 for r in mr if r['difficulty'] == d)}"
                              for d in ("medium", "hard") if any(r["difficulty"] == d for r in mr)},
            # calibration: when the agent says "I'm done and verified", how often is it right?
            "self_check_precision": round(100 * sum(r["resolved"] for r in accepted) / len(accepted), 1) if accepted else None,
            "avg_steps": round(statistics.mean(r["steps"] for r in mr), 1) if mr else 0,
            "avg_seconds": round(statistics.mean(r["seconds"] for r in mr), 1) if mr else 0,
            "total_cost": round(sum(r["cost"] for r in mr), 4),
            "cost_per_fix": round(sum(r["cost"] for r in mr) / len(solved), 4) if solved else None,
            "total_tokens": sum(r["prompt_tokens"] + r["completion_tokens"] for r in mr),
            "outcomes": {o: sum(1 for r in mr if r.get("outcome") == o) for o in
                         ("resolved", "partial_fix", "wrong_fix", "broke_existing_tests", "no_change", "api_error")},
        })
    return sorted(out, key=lambda s: (-s["rate"], -s["hidden_test_rate"], s["total_cost"]))


def leaderboard_markdown(rows: list[dict[str, Any]]) -> str:
    summ = summarize(rows)
    tasks = list(dict.fromkeys(r["task"] for r in rows))
    lines = ["| Rank | Agent | Resolved | Rate | Hidden tests passed | Self-check precision | Avg steps | Cost | Cost / fix |",
             "|---:|---|---:|---:|---:|---:|---:|---:|---:|"]
    for i, s in enumerate(summ, 1):
        cpf = f"${s['cost_per_fix']:.4f}" if s["cost_per_fix"] is not None else "-"
        scp = f"{s['self_check_precision']}%" if s["self_check_precision"] is not None else "-"
        lines.append(f"| {i} | `{s['config']}` | {s['resolved']}/{s['total']} | **{s['rate']}%** | "
                     f"{s['hidden_test_rate']}% | {scp} | {s['avg_steps']} | ${s['total_cost']:.4f} | {cpf} |")
    lines += ["", "| Task | " + " | ".join(f"`{s['config']}`" for s in summ) + " |",
              "|---|" + "---:|" * len(summ)]
    icons = {"resolved": "✅", "partial_fix": "🟡", "wrong_fix": "❌", "broke_existing_tests": "💥",
             "no_change": "➖", "api_error": "⚠️"}
    for t in tasks:
        cells = []
        for s in summ:
            r = next((r for r in rows if r["config"] == s["config"] and r["task"] == t), None)
            cells.append("-" if r is None else
                         f"{icons.get(r.get('outcome', ''), '?')} {r.get('hidden_tests_passed', 0)}/{r.get('hidden_tests_total', 0)}")
        lines.append(f"| {t} | " + " | ".join(cells) + " |")
    lines += ["", "✅ resolved · 🟡 partial fix · ❌ wrong fix · 💥 broke existing tests · ➖ no change · ⚠️ API error. "
              "Cells show hidden tests passed."]
    return "\n".join(lines) + "\n"


def write_reports(rows: list[dict[str, Any]], out_dir: Path) -> None:
    from .report import render_html
    (out_dir / "results.json").write_text(json.dumps(
        {"generated": time.strftime("%Y-%m-%d %H:%M:%S"), "summary": summarize(rows), "runs": rows},
        indent=2), encoding="utf-8")
    md = leaderboard_markdown(rows)
    (out_dir / "leaderboard.md").write_text("# Bugsmith leaderboard\n\n" + md, encoding="utf-8")
    (out_dir / "report.html").write_text(render_html(rows, out_dir), encoding="utf-8")
    say("\n" + md)
    say(f"Reports written to {out_dir}")


# ---------------------------------------------------------------- benchmark self-check
def validate_benchmark(tasks: list[Task]) -> bool:
    """Prove every task is a real, fair bug: visible tests pass on the original code, hidden tests
    fail on it, and both pass with the reference solution."""
    all_ok = True
    for task in tasks:
        with tempfile.TemporaryDirectory(prefix="bugsmith_val_") as tmp:
            ws = copy_repo(task.repo, Path(tmp) / task.id)
            before = grade(task, ws)
            sol = task.path / "solution"
            for f in sol.rglob("*.py"):
                dest = ws / f.relative_to(sol)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(f, dest)
            after = grade(task, ws)
        ok = before["visible_passed"] and not before["hidden_passed"] and after["resolved"]
        all_ok &= ok
        print(f"{'OK  ' if ok else 'FAIL'} {task.id:<22} {task.difficulty:<7} buggy: visible={before['visible_passed']} "
              f"hidden={before['hidden_tests_passed']}/{before['hidden_tests_total']}  "
              f"solution: {after['hidden_tests_passed']}/{after['hidden_tests_total']}")
        if not after["resolved"]:
            print(after["hidden_output"])
    return all_ok
