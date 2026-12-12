"""Command line interface.

    python -m bugsmith list                               # show benchmark tasks
    python -m bugsmith validate                           # prove every task is a real, fair bug
    python -m bugsmith bench --models mock/oracle         # offline smoke test, no API key needed
    python -m bugsmith bench --models A,B --strategies solo,team --attempts 2 --workers 4
    python -m bugsmith fix --repo ./myproject --issue issue.md --strategy team
    python -m bugsmith serve                              # web dashboard on http://localhost:8765
    python -m bugsmith report results/run_x               # rebuild a report
    python -m bugsmith merge results/run_a results/run_b --out results/combined
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

from .evaluate import (ClientFactory, RunSpec, copy_repo, load_tasks, make_patch, reset_repo,
                       run_benchmark, validate_benchmark, write_reports)
from .llm import load_dotenv
from .strategies import STRATEGIES, SolveConfig, Solver
from .tools import Workspace


_AUTO_CACHE: dict[str, list[str]] = {}


def _resolve_auto(models: list[str]) -> list[str]:
    """'nim:auto' / 'nim:auto2' -> the best 1 / 2 NVIDIA models that pass a live tool-calling test.

    The choice is saved in results/nvidia_models.json so every later run (and --resume on
    another day) keeps using the same models.
    """
    out = []
    for m in models:
        if m not in ("nim:auto", "nim:auto2"):
            out.append(m)
            continue
        want = 2 if m == "nim:auto2" else 1
        if m not in _AUTO_CACHE:
            cache = Path("results/nvidia_models.json")
            chosen: list[str] = []
            if cache.exists():
                try:
                    chosen = json.loads(cache.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    chosen = []
            if len(chosen) < want:
                from .llm import nvidia_models, nvidia_ranked, tool_call_works
                try:
                    ranked = nvidia_ranked(nvidia_models())
                except Exception as e:
                    sys.exit(f"Could not list NVIDIA models: {e}\n-> Check NVIDIA_API_KEY in nvidia.env")
                print(f"[nvidia] Testing candidates (best first): {', '.join(ranked[:6])}")
                for cand in ranked:
                    if cand in chosen:
                        continue
                    ok, detail = tool_call_works("nim:" + cand)
                    print(f"  {'OK  ' if ok else 'SKIP'} {cand}: {detail}")
                    if ok:
                        chosen.append(cand)
                    if len(chosen) >= 2:
                        break
                if not chosen:
                    sys.exit("No NVIDIA model answered a tool-calling test right now. Try again later.")
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text(json.dumps(chosen), encoding="utf-8")
            _AUTO_CACHE[m] = ["nim:" + c for c in chosen[:want]]
            print(f"[nvidia] Using: {', '.join(_AUTO_CACHE[m])}")
        out += _AUTO_CACHE[m]
    return out


def _models(arg: str | None) -> list[str]:
    raw = arg or os.environ.get("BUGSMITH_MODEL", "")
    models = _resolve_auto([m.strip() for m in raw.split(",") if m.strip()])
    if not models:
        sys.exit("No model given. Use --models / --model, or set BUGSMITH_MODEL in .env "
                 "(see .env.example). Use 'mock/oracle' for an offline test.")
    return models


def _role_models(args: argparse.Namespace) -> dict[str, str]:
    return {r: m for r, m in (("planner", args.planner_model), ("reviewer", args.reviewer_model),
                              ("coach", args.coach_model)) if m}


def _solve_config(args: argparse.Namespace, strategy: str) -> SolveConfig:
    return SolveConfig(strategy=strategy, attempts=args.attempts, max_steps=args.max_steps,
                       review_rounds=args.review_rounds, max_cost=args.max_cost,
                       verbose=not getattr(args, "quiet", False))


def cmd_list(args: argparse.Namespace) -> None:
    tasks = load_tasks()
    for t in tasks:
        print(f"{t.id:<22} {t.difficulty:<7} {t.hidden_test_count:>2} hidden tests  {t.title}")
    print(f"\n{len(tasks)} tasks, {sum(t.hidden_test_count for t in tasks)} hidden tests")


def cmd_validate(args: argparse.Namespace) -> None:
    ok = validate_benchmark(load_tasks(args.tasks.split(",") if args.tasks else None))
    sys.exit(0 if ok else 1)


def _collect_rows(out: Path) -> list[dict]:
    """All graded runs saved in a results folder (across several days of --resume runs)."""
    rows = []
    for f in sorted((out / "trajectories").glob("*.json")):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        from .evaluate import is_infra_failure
        if data.get("outcome") == "api_error" or is_infra_failure(data):
            continue
        data.pop("trajectory", None)
        rows.append(data)
    return rows


def _budget_plan(args: argparse.Namespace, tasks: list, strategies: list[str], out: Path):
    """Fit the run into the free requests left today (free OpenRouter accounts get 50/day)."""
    from .llm import key_status
    models = _models(args.models)
    if all(m.startswith(("mock/", "ollama/", "nim:")) for m in models):
        return tasks, strategies  # local models and NVIDIA's API have no daily quota
    st = key_status()
    key, credits = st.get("key", {}), st.get("credits", {})
    if "error" in key:
        sys.exit(f"[budget] Could not check your key: {key['error']}")
    balance = float(credits.get("total_credits") or 0) - float(credits.get("total_usage") or 0)
    free = key.get("free_model_daily_requests") or {}
    uses_free_models = all(m.endswith(":free") or m == "openrouter/free" for m in models)
    if not uses_free_models and balance > 0:
        print(f"[budget] Paid models with ${balance:.2f} of credits: running the full plan (max ${args.max_cost or 'no limit'}/task).")
        return tasks, strategies
    remaining = free.get("remaining")
    if remaining is None:
        return tasks, strategies
    per_task = args.max_steps  # worst case: one request per step
    need = per_task * len(tasks) * len(strategies) * len(models)
    print(f"[budget] Free requests left today: {remaining}/{free.get('limit', '?')}. "
          f"Full plan needs up to ~{need}.")
    if remaining >= need:
        return tasks, strategies
    if remaining < per_task:
        sys.exit(f"[budget] Only {remaining} free requests left today: not enough for even one task. "
                 "It resets at 01:00 Paris time. Run this again tomorrow (finished tasks are kept).")
    done = {(d["config"], d["task"]) for d in _collect_rows(out)}
    pending = [t for t in tasks if (models[0], t.id) not in done]
    medium = [t for t in pending if t.difficulty == "medium"]
    hard = [t for t in pending if t.difficulty == "hard"]
    mixed = [t for pair in zip(medium, hard, strict=False) for t in pair] + medium[len(hard):] + hard[len(medium):]
    n = max(1, remaining // (per_task * len(models)))
    chosen = mixed[:n]
    if not chosen:
        print("[budget] Every task already has a result for this model in solo mode.")
        return [], ["solo"]
    print(f"[budget] Running {len(chosen)} task(s) today in solo mode: {', '.join(t.id for t in chosen)}")
    print(f"[budget] Run this again on the next days to complete the benchmark ({len(pending) - len(chosen)} left after today).")
    return chosen, ["solo"]


def _keep_awake() -> None:
    """Windows: stop the PC from going to sleep while a benchmark is running."""
    if os.name == "nt":
        try:
            import ctypes
            ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
            ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
        except Exception:
            pass


def cmd_bench(args: argparse.Namespace) -> None:
    _keep_awake()
    tasks = load_tasks(args.tasks.split(",") if args.tasks else None, difficulty=args.difficulty)
    out = Path(args.out or f"results/run_{time.strftime('%Y%m%d_%H%M%S')}")
    strategies = [s.strip() for s in args.strategies.split(",") if s.strip()]
    bad = [s for s in strategies if s not in STRATEGIES]
    if bad:
        sys.exit(f"Unknown strategy {bad}; choose from {STRATEGIES}")
    if args.auto_budget:
        if args.max_steps > 15:
            args.max_steps = 15  # keeps each task within a predictable number of requests
        tasks, strategies = _budget_plan(args, tasks, strategies, out)
    from . import evaluate
    on_event = None
    if args.json_events:
        def on_event(job: str, event: dict) -> None:
            # one JSON object per line, read by the Node.js gateway and streamed to the browser
            evaluate.say("@@EVENT " + json.dumps({"job": job, **event}, default=str))
    rows = []
    for strategy in strategies:
        if not tasks:
            break
        specs = [RunSpec(m, strategy, args.attempts, _role_models(args)) for m in _models(args.models)]
        rows += run_benchmark(specs, tasks, out, _solve_config(args, strategy), workers=args.workers,
                              resume=args.resume, on_event=on_event)
        if evaluate._quota_stop.is_set():
            break
    if args.resume or len(strategies) > 1:
        all_rows = _collect_rows(out) if args.resume else rows
        if all_rows:
            write_reports(all_rows, out)
    print(f"\nOpen {out / 'report.html'} in your browser, or run: python -m bugsmith serve")


# Folders never copied when fixing someone's project (environments, caches, build output).
FIX_IGNORE = ("__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache", "fix_runs", "bugsmith_runs",
              ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "*.pyc", "*.egg-info")


def _changed_files(before: Path, after: Path) -> list[str]:
    """Relative paths that differ between two copies (added, removed or edited), caches excluded."""
    def files(root: Path) -> dict[str, Path]:
        return {p.relative_to(root).as_posix(): p for p in root.rglob("*")
                if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc"}
    a, b = files(before), files(after)
    return sorted(rel for rel in a.keys() | b.keys()
                  if rel not in a or rel not in b or a[rel].read_bytes() != b[rel].read_bytes())


def cmd_fix(args: argparse.Namespace) -> None:
    import shutil
    repo = Path(args.repo).resolve()
    if not repo.is_dir():
        sys.exit(f"{repo} is not a directory")
    issue = Path(args.issue).read_text(encoding="utf-8") if os.path.isfile(args.issue) else args.issue
    if args.workdir:
        # Website mode: an untouched "before" copy and an "after" copy the AI edits. `bugsmith apply`
        # later copies the changes into the real project only if those files were not edited meanwhile.
        work = Path(args.workdir).resolve()
        original, target = work / "before", work / "after"
        shutil.copytree(repo, original, ignore=shutil.ignore_patterns(*FIX_IGNORE))
        shutil.copytree(original, target)
    elif args.in_place:
        target = repo
        original = Path("bugsmith_runs") / f"_original_{repo.name}_{time.strftime('%Y%m%d_%H%M%S')}"
        copy_repo(repo, original)
    else:
        target = Path("bugsmith_runs") / f"{repo.name}_{time.strftime('%Y%m%d_%H%M%S')}"
        copy_repo(repo, target)
        original = repo
        print(f"Working on a copy: {target}  (use --in-place to edit the original)")
    model = _models(args.model)[0]
    on_event = None
    if args.json_events:
        from . import evaluate
        on_event = lambda event: evaluate.say("@@EVENT " + json.dumps({"job": "fix", **event}, default=str))  # noqa: E731

    class _T:  # minimal task stand-in for the client factory
        path = repo
    cfg = _solve_config(args, args.strategy)
    if getattr(args, "fast", False):
        # Website mode: the agent gets the project up front, so it needs far fewer round trips.
        from .context import project_context
        cfg.context = project_context(target, issue)
        cfg.planner_steps, cfg.reviewer_steps, cfg.review_rounds = 8, 8, 1
        # If the project's tests still fail after the change, one more try with what was learned
        cfg.attempts, cfg.retry_only_if_tests_fail = max(cfg.attempts, 2), True
    started = time.time()
    solver = Solver(ClientFactory(model, _T(), _role_models(args)), cfg, on_event=on_event)
    res = solver.solve(Workspace(target), issue, reset=lambda: reset_repo(original, target),
                       diff_fn=lambda: make_patch(original, target))
    patch = make_patch(original, target)
    files = _changed_files(original, target) if args.workdir else list(res.files_changed)
    if args.result_json:
        Path(args.result_json).write_text(json.dumps({
            "accepted": res.accepted, "attempts": res.attempts_used, "steps": res.steps, "cost": res.cost,
            "summary": res.summary, "error": res.error, "files": files, "patch": patch,
            "has_tests": res.has_tests, "tests_pass": res.tests_pass, "finished": res.finished, "seconds": round(time.time() - started, 1),
        }, default=str), encoding="utf-8")
    print("\n" + "=" * 70)
    print(f"Self-check passed: {res.accepted}   attempts: {res.attempts_used}   steps: {res.steps}   cost: ${res.cost:.4f}")
    print(f"Files changed: {', '.join(files) or 'none'}")
    print(f"Summary: {res.summary or res.error}")
    if patch and not args.json_events:
        print("\n" + patch)


def cmd_apply(args: argparse.Namespace) -> None:
    """Copy a website fix into the real project (or undo it), refusing files edited since the fix started."""
    work, repo = Path(args.workdir).resolve(), Path(args.repo).resolve()
    before, after = work / "before", work / "after"
    if not (before.is_dir() and after.is_dir() and repo.is_dir()):
        print(json.dumps({"ok": False, "error": "missing_copy"}))
        sys.exit(2)
    src, expect = (before, after) if args.revert else (after, before)
    files = _changed_files(before, after)
    conflicts = []
    for rel in files:
        current, expected = repo / rel, expect / rel
        if expected.exists() != current.exists() or (current.exists() and current.read_bytes() != expected.read_bytes()):
            conflicts.append(rel)
    if conflicts:
        print(json.dumps({"ok": False, "error": "changed_since", "files": conflicts}))
        sys.exit(2)
    for rel in files:
        dest, new = repo / rel, src / rel
        if new.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(new.read_bytes())
        elif dest.exists():
            dest.unlink()
    marker = work / "applied"
    if args.revert:
        marker.unlink(missing_ok=True)
    else:
        marker.write_text(time.strftime("%Y-%m-%d %H:%M:%S"), encoding="utf-8")
    print(json.dumps({"ok": True, "files": files, "reverted": bool(args.revert)}))


def cmd_report(args: argparse.Namespace) -> None:
    run = Path(args.run)
    rows = json.loads((run / "results.json").read_text(encoding="utf-8"))["runs"]
    write_reports(rows, run)


def cmd_merge(args: argparse.Namespace) -> None:
    import shutil
    out = Path(args.out)
    (out / "trajectories").mkdir(parents=True, exist_ok=True)
    rows, seen = [], set()
    for run in map(Path, args.runs):
        for r in json.loads((run / "results.json").read_text(encoding="utf-8"))["runs"]:
            key = (r["config"], r["task"])
            if key not in seen:
                seen.add(key)
                rows.append(r)
        for f in (run / "trajectories").glob("*.json"):
            shutil.copy(f, out / "trajectories" / f.name)
    write_reports(rows, out)


def cmd_status(args: argparse.Namespace) -> None:
    from .llm import OpenRouterClient, key_status
    st = key_status()
    key, credits = st.get("key", {}), st.get("credits", {})
    print("=" * 60)
    print("OpenRouter account status (this check costs nothing)")
    print("=" * 60)
    if "error" in key:
        print(f"Key check failed: {key['error']}")
        print("-> If this says 401, the key in bugsmith.env is wrong or was revoked.")
    else:
        free = key.get("free_model_daily_requests") or {}
        print(f"Key                 : {key.get('label', '?')}  (masked by OpenRouter)")
        print(f"Free-tier account   : {'yes' if key.get('is_free_tier') else 'no (credits purchased)'}")
        if free:
            print(f"Free-model requests : {free.get('remaining', '?')} left today of {free.get('limit', '?')} "
                  f"(used {free.get('used', '?')}; resets at 00:00 UTC = 01:00 Paris)")
        lim = key.get("limit")
        print(f"Key spending limit  : {'none' if lim is None else '$' + format(lim, '.2f')}"
              + ("" if key.get("limit_remaining") is None else f"  (${key['limit_remaining']:.2f} left)"))
        print(f"Spent with this key : ${float(key.get('usage') or 0):.4f} total, "
              f"${float(key.get('usage_daily') or 0):.4f} today")
    if "error" in credits:
        print(f"Credits balance     : unavailable ({credits['error']})")
    elif credits:
        total, used = float(credits.get("total_credits") or 0), float(credits.get("total_usage") or 0)
        print(f"Credits balance     : ${total - used:.2f} left  (${total:.2f} bought, ${used:.2f} used)")
    if args.ping:
        model = _models(args.model)[0]
        print(f"\nSending ONE tiny test request to {model} ...")
        try:
            r = OpenRouterClient(model, max_retries=1, max_tokens=20).chat(
                [{"role": "user", "content": "Reply with exactly: pong"}], [])
            print(f"OK - the model answered: {r.content.strip()[:60]!r}  (cost ${r.cost:.6f})")
        except Exception as e:
            print(f"FAILED - {e}")
    print("=" * 60)


def cmd_nvidia(args: argparse.Namespace) -> None:
    from .llm import nvidia_models
    print("=" * 60)
    print("NVIDIA API catalog check")
    print("=" * 60)
    try:
        ids = nvidia_models()
    except Exception as e:
        from .llm import describe_env_file
        print(f"FAILED to list models: {e}")
        print("-> " + describe_env_file("nvidia.env", "NVIDIA_API_KEY", "nvapi-"))
        print("-> The line must look like: NVIDIA_API_KEY=nvapi-xxxxxxxx  (then Ctrl+S)")
        sys.exit(1)
    print(f"Your key works: {len(ids)} models available.")
    wanted = [m.split(":", 1)[1] for m in _models(args.models) if m.startswith("nim:")]  # tests auto picks
    for w in wanted:
        print(f"  {'OK     ' if w in ids else 'MISSING'} {w}")
    hints = ("coder", "deepseek", "kimi", "glm", "devstral", "nemotron", "gpt-oss", "qwen3")
    print("\nCoding/agent models in your catalog:")
    for m in ids:
        if any(h in m.lower() for h in hints):
            print(f"  nim:{m}")
    print("=" * 60)


def cmd_serve(args: argparse.Namespace) -> None:
    from .server import serve
    serve(args.host, args.port, Path(args.results))


def _common(p: argparse.ArgumentParser) -> None:
    p.add_argument("--attempts", type=int, default=1, help="attempts with self-reflection between them")
    p.add_argument("--max-steps", type=int, default=30, help="tool calls per agent")
    p.add_argument("--review-rounds", type=int, default=2, help="team mode: reviewer feedback rounds")
    p.add_argument("--max-cost", type=float, default=None, help="stop a task above this $ amount")
    p.add_argument("--planner-model", help="team mode: model for the planner (default: same model)")
    p.add_argument("--reviewer-model", help="team mode: model for the reviewer")
    p.add_argument("--coach-model", help="model that writes lessons between attempts")


class _Tee:
    """Mirror console output into a log file (set BUGSMITH_LOG=path)."""

    def __init__(self, stream, log):
        self.stream, self.log = stream, log

    def write(self, data):
        self.stream.write(data)
        self.log.write(data)
        self.log.flush()
        return len(data)

    def flush(self):
        self.stream.flush()

    def __getattr__(self, name):
        return getattr(self.stream, name)


def main(argv: list[str] | None = None) -> None:
    # Windows consoles often use cp1252; avoid crashing on the emoji in reports.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    load_dotenv()
    load_dotenv("bugsmith.env")  # alternative name (some tools refuse to create .env files)
    load_dotenv("nvidia.env")    # NVIDIA_API_KEY for nim: models
    if os.environ.get("BUGSMITH_LOG"):
        Path(os.environ["BUGSMITH_LOG"]).parent.mkdir(parents=True, exist_ok=True)
        log = open(os.environ["BUGSMITH_LOG"], "a", encoding="utf-8")
        sys.stdout, sys.stderr = _Tee(sys.stdout, log), _Tee(sys.stderr, log)
    p = argparse.ArgumentParser(prog="bugsmith", description="Autonomous bug-fixing agents + benchmark")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="list benchmark tasks").set_defaults(func=cmd_list)

    v = sub.add_parser("validate", help="check the benchmark itself is sound")
    v.add_argument("--tasks")
    v.set_defaults(func=cmd_validate)

    b = sub.add_parser("bench", help="run agents on the benchmark")
    b.add_argument("--models", help="comma-separated OpenRouter model ids, or mock/oracle, mock/noop, mock/flaky")
    b.add_argument("--strategies", default="solo", help="comma-separated: solo,team")
    b.add_argument("--tasks", help="comma-separated task ids (default: all)")
    b.add_argument("--difficulty", choices=["medium", "hard"])
    b.add_argument("--out", help="output directory (default results/run_<timestamp>)")
    b.add_argument("--workers", type=int, default=1, help="tasks to run in parallel")
    b.add_argument("--resume", action="store_true", help="skip runs already in --out")
    b.add_argument("--quiet", action="store_true")
    b.add_argument("--json-events", action="store_true",
                   help="print one '@@EVENT {json}' line per agent step (used by the web gateway)")
    b.add_argument("--auto-budget", action="store_true",
                   help="check the OpenRouter quota first and shrink the run to fit the free requests left today")
    _common(b)
    b.set_defaults(func=cmd_bench)

    f = sub.add_parser("fix", help="fix a bug in your own Python repo")
    f.add_argument("--repo", required=True)
    f.add_argument("--issue", required=True, help="path to an issue file, or the issue text itself")
    f.add_argument("--model")
    f.add_argument("--strategy", default="solo", choices=STRATEGIES)
    f.add_argument("--in-place", action="store_true")
    f.add_argument("--workdir", help="(website) keep before/after copies here so the fix can be applied or undone later")
    f.add_argument("--result-json", help="(website) write the outcome, changed files and patch to this file")
    f.add_argument("--json-events", action="store_true", help="(website) print one @@EVENT JSON line per agent step")
    f.add_argument("--fast", action="store_true", help="(website) give the AI the project up front and use a lean prompt")
    _common(f)
    f.set_defaults(func=cmd_fix)

    ap = sub.add_parser("apply", help="(website) copy a fix made with --workdir into the project, or undo it")
    ap.add_argument("--workdir", required=True)
    ap.add_argument("--repo", required=True)
    ap.add_argument("--revert", action="store_true")
    ap.set_defaults(func=cmd_apply)

    r = sub.add_parser("report", help="rebuild report.html / leaderboard.md for a run")
    r.add_argument("run")
    r.set_defaults(func=cmd_report)

    m = sub.add_parser("merge", help="combine several runs into one leaderboard")
    m.add_argument("runs", nargs="+")
    m.add_argument("--out", required=True)
    m.set_defaults(func=cmd_merge)

    st = sub.add_parser("status", help="check your OpenRouter key: free requests left today, credits")
    st.add_argument("--ping", action="store_true", help="also send one tiny real request (uses 1 request)")
    st.add_argument("--model")
    st.set_defaults(func=cmd_status)

    nv = sub.add_parser("nvidia", help="check your NVIDIA key and list coding models")
    nv.add_argument("--models")
    nv.set_defaults(func=cmd_nvidia)

    s = sub.add_parser("serve", help="web dashboard: browse results and launch live runs")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--results", default="results")
    s.set_defaults(func=cmd_serve)

    args = p.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
