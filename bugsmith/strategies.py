"""Solving strategies built on top of the Agent.

* ``solo``  - one agent explores, fixes and verifies.
* ``team``  - a planner investigates (read-only), a coder implements, and an adversarial reviewer
              tests every requirement and can send the coder back with feedback.

Both can run several ``attempts`` (Reflexion-style): when an attempt fails a check the agent itself
can see (it did not finish, nothing changed, the visible tests fail, or the reviewer rejected it),
the repo is reset, a coach model writes "lessons learned" from the failed log, and the next attempt
starts with those lessons. Hidden tests are never used for these decisions, so the score stays honest.
If no attempt passes its checks, the best-scoring attempt is kept.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from collections.abc import Callable

from .agent import (CODER_PROMPT, FAST_PROMPT, PLANNER_PROMPT, REFLECT_PROMPT, REVIEWER_PROMPT, SUBMIT_PLAN,
                    SUBMIT_REVIEW, SYSTEM_PROMPT, Agent, AgentResult, EventFn)
from .tools import EDIT_TOOLS, READ_ONLY_TOOLS, Workspace, find_tests, run_unittest

STRATEGIES = ("solo", "team")


@dataclass
class SolveConfig:
    strategy: str = "solo"
    attempts: int = 1
    max_steps: int = 30
    planner_steps: int = 15
    reviewer_steps: int = 15
    review_rounds: int = 2
    max_cost: float | None = None
    verbose: bool = True
    context: str = ""  # website mode: project map + relevant files, given to the agent up front
    # Website mode: try again only when the project's own tests show the fix did not work
    retry_only_if_tests_fail: bool = False


@dataclass
class SolveResult:
    finished: bool = False
    accepted: bool = False
    summary: str = ""
    files_changed: list[str] = field(default_factory=list)
    steps: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0
    seconds: float = 0.0
    error: str = ""
    has_tests: bool = False
    tests_pass: bool = False
    attempts_used: int = 0
    chosen_attempt: int = 0
    attempts: list[dict[str, Any]] = field(default_factory=list)
    trajectory: list[dict[str, Any]] = field(default_factory=list)

    def add(self, r: AgentResult, attempt: int) -> None:
        self.steps += r.steps
        self.prompt_tokens += r.prompt_tokens
        self.completion_tokens += r.completion_tokens
        self.cost += r.cost
        self.seconds = round(self.seconds + r.seconds, 1)
        for t in r.trajectory:
            self.trajectory.append({"attempt": attempt, **t})


def _snapshot(root: Path) -> dict[str, str]:
    files = {}
    for p in root.rglob("*.py"):
        rel = p.relative_to(root)
        if rel.parts[0] in ("tests", "_hidden") or "__pycache__" in rel.parts:
            continue
        files[rel.as_posix()] = p.read_text(encoding="utf-8")
    return files


def _restore(root: Path, snap: dict[str, str]) -> None:
    for rel, _ in _snapshot(root).items():
        if rel not in snap:
            (root / rel).unlink()
    for rel, text in snap.items():
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")


def _condense(trajectory: list[dict[str, Any]], limit: int = 7000) -> str:
    lines = []
    for t in trajectory:
        if t.get("tool"):
            args = json.dumps(t.get("args", {}))[:300]
            out = (t.get("output") or "").replace("\n", " ")[:300]
            lines.append(f"[{t.get('role')}] {t['tool']}({args}) -> {out}")
        elif t.get("thought"):
            lines.append(f"[{t.get('role')}] says: {t['thought'][:300]}")
    text = "\n".join(lines)
    return text[-limit:]


class Solver:
    def __init__(self, client_for: Callable[[str], Any], config: SolveConfig,
                 on_event: EventFn | None = None, log_prefix: str = ""):
        """``client_for(role)`` returns an LLM client for 'solo', 'planner', 'coder', 'reviewer' or 'coach'."""
        if config.strategy not in STRATEGIES:
            raise ValueError(f"unknown strategy {config.strategy!r}; choose from {STRATEGIES}")
        self.client_for = client_for
        self.cfg = config
        self.on_event = on_event
        self.log_prefix = log_prefix

    def _emit(self, event: dict[str, Any]) -> None:
        if self.on_event:
            try:
                self.on_event(event)
            except Exception:
                pass

    def _agent(self, role: str, **kw: Any) -> Agent:
        return Agent(self.client_for(role), verbose=self.cfg.verbose, max_cost=self.cfg.max_cost,
                     role=role, on_event=self.on_event, log_prefix=self.log_prefix, **kw)

    # ------------------------------------------------------------- one attempt
    def _attempt_solo(self, ws: Workspace, issue: str, lessons: str, out: SolveResult, n: int) -> dict[str, Any]:
        if self.cfg.context:
            task = f"The user's request:\n\n<request>\n{issue.strip()}\n</request>\n\n{self.cfg.context}\n"
        else:
            task = f"Here is the issue to fix:\n\n<issue>\n{issue.strip()}\n</issue>\n"
        if lessons:
            task += f"\nA previous attempt failed. Lessons learned:\n<lessons>\n{lessons}\n</lessons>\n"
        task += "\nMake the change now." if self.cfg.context else "\nStart by exploring the repository."
        r = self._agent("solo", max_steps=self.cfg.max_steps, system_prompt=FAST_PROMPT if self.cfg.context else SYSTEM_PROMPT,
                        tools=EDIT_TOOLS).run(ws, task)
        out.add(r, n)
        return {"finished": r.finished, "summary": r.summary, "error": r.error, "approved": None}

    def _attempt_team(self, ws: Workspace, issue: str, lessons: str, out: SolveResult, n: int,
                      diff_fn: Callable[[], str]) -> dict[str, Any]:
        issue_block = f"<issue>\n{issue.strip()}\n</issue>"
        if self.cfg.context:
            issue_block += f"\n\nThe project files are included below, complete and current:\n{self.cfg.context}"
        lesson_block = f"\n\nA previous attempt failed. Lessons learned:\n<lessons>\n{lessons}\n</lessons>" if lessons else ""

        planner = self._agent("planner", max_steps=self.cfg.planner_steps, system_prompt=PLANNER_PROMPT,
                              tools=READ_ONLY_TOOLS, terminal_tools=[SUBMIT_PLAN])
        p = planner.run(ws, f"{issue_block}{lesson_block}\n\nInvestigate and submit your plan.")
        out.add(p, n)
        plan = p.final_args.get("plan") or "(the planner did not produce a plan; investigate yourself)"
        if p.error and not p.finished:
            return {"finished": False, "summary": "", "error": f"planner: {p.error}", "approved": None}

        coder_task = f"{issue_block}{lesson_block}\n\n<plan>\n{plan}\n</plan>\n\nImplement the fix."
        approved: bool | None = None
        summary, error, finished = "", "", False
        for rnd in range(self.cfg.review_rounds + 1):
            c = self._agent("coder", max_steps=self.cfg.max_steps, system_prompt=CODER_PROMPT,
                            tools=EDIT_TOOLS).run(ws, coder_task)
            out.add(c, n)
            summary, finished = c.summary or summary, c.finished
            if c.error:
                error = f"coder: {c.error}"
                break
            if rnd == self.cfg.review_rounds:
                break  # no review budget left
            diff = diff_fn() or "(no changes)"
            reviewer = self._agent("reviewer", max_steps=self.cfg.reviewer_steps, system_prompt=REVIEWER_PROMPT,
                                   tools=READ_ONLY_TOOLS, terminal_tools=[SUBMIT_REVIEW])
            v = reviewer.run(ws, f"{issue_block}\n\n<coder_summary>\n{c.summary}\n</coder_summary>\n\n"
                                 f"<diff>\n{diff[:12000]}\n</diff>\n\nReview the fix.")
            out.add(v, n)
            verdict = str(v.final_args.get("verdict", "")).lower()
            feedback = str(v.final_args.get("feedback", ""))
            self._emit({"type": "review", "attempt": n, "round": rnd, "verdict": verdict or "none",
                        "feedback": feedback[:1500]})
            if not v.finished:
                approved = None
                break
            approved = verdict == "approve"
            if approved:
                break
            coder_task = (f"{issue_block}\n\n<plan>\n{plan}\n</plan>\n\nYou already changed the code "
                          f"(current diff below), but the reviewer requested changes.\n\n<diff>\n{diff[:12000]}\n"
                          f"</diff>\n\n<review_feedback>\n{feedback}\n</review_feedback>\n\nAddress every point.")
        return {"finished": finished, "summary": summary, "error": error, "approved": approved}

    # ------------------------------------------------------------- reflection
    def _reflect(self, issue: str, trajectory: list[dict[str, Any]], signals: dict[str, Any],
                 out: SolveResult) -> str:
        client = self.client_for("coach")
        msgs = [{"role": "system", "content": REFLECT_PROMPT},
                {"role": "user", "content": f"<issue>\n{issue}\n</issue>\n\n<signals>\n{json.dumps(signals)}\n"
                                            f"</signals>\n\n<log>\n{_condense(trajectory)}\n</log>"}]
        try:
            resp = client.chat(msgs, [])
            out.prompt_tokens += resp.prompt_tokens
            out.completion_tokens += resp.completion_tokens
            out.cost += resp.cost
            text = resp.content.strip()
        except Exception as e:
            text = ""
            self._emit({"type": "error", "message": f"coach: {e}"})
        if not text:
            text = "- The previous attempt did not pass its own checks. Re-read every requirement in the issue.\n" \
                   f"- Signals: {json.dumps(signals)}"
        self._emit({"type": "lessons", "text": text[:2000]})
        return text

    # ------------------------------------------------------------- main
    def solve(self, ws: Workspace, issue: str, reset: Callable[[], None], diff_fn: Callable[[], str]) -> SolveResult:
        out = SolveResult()
        lessons = ""
        best: tuple[int, int, dict[str, str], dict[str, Any]] | None = None
        for n in range(1, max(1, self.cfg.attempts) + 1):
            if n > 1:
                reset()
                ws.files_changed.clear()
            self._emit({"type": "attempt", "attempt": n})
            start = len(out.trajectory)
            if self.cfg.strategy == "team":
                info = self._attempt_team(ws, issue, lessons, out, n, diff_fn)
            else:
                info = self._attempt_solo(ws, issue, lessons, out, n)
            test_dir = find_tests(ws.root)
            out.has_tests = test_dir is not None
            tests_ok, _ = run_unittest(ws.root, test_dir) if test_dir else (True, "")
            changed = bool(diff_fn())
            signals = {"finished": info["finished"], "changed_code": changed, "visible_tests_pass": tests_ok,
                       "reviewer_approved": info["approved"], "error": info["error"]}
            accepted = info["finished"] and changed and tests_ok and info["approved"] is not False
            score = (2 if info["approved"] else 0) + (2 if tests_ok and changed else 0) + (1 if info["finished"] else 0)
            out.attempts.append({"attempt": n, **signals, "accepted": accepted, "summary": info["summary"]})
            self._emit({"type": "attempt_done", "attempt": n, "accepted": accepted, "signals": signals})
            if best is None or score >= best[0]:
                best = (score, n, _snapshot(ws.root), info)
            out.attempts_used = n
            if accepted:
                break
            if self.cfg.max_cost is not None and out.cost > self.cfg.max_cost:
                out.error = f"cost budget ${self.cfg.max_cost} exceeded"
                break
            if self.cfg.retry_only_if_tests_fail and not (test_dir and changed and not tests_ok):
                break  # no tests, or nothing changed: another try would only guess again
            if n < self.cfg.attempts:
                lessons = self._reflect(issue, out.trajectory[start:], signals, out)

        assert best is not None
        _, chosen, snap, info = best
        if chosen != out.attempts_used:
            _restore(ws.root, snap)
        out.chosen_attempt = chosen
        out.accepted = out.attempts[chosen - 1]["accepted"]
        out.tests_pass = bool(out.attempts[chosen - 1]["visible_tests_pass"])
        out.finished = bool(info["finished"])
        out.summary = info["summary"]
        out.error = out.error or info["error"]
        out.files_changed = sorted(_changed_files(diff_fn()))
        out.cost = round(out.cost, 6)
        return out


def _changed_files(diff: str) -> set[str]:
    return {line[6:].strip() for line in diff.splitlines() if line.startswith("+++ b/")}
