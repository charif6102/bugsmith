"""Tests for strategies (team, reflexion), grading details, resume, and the web server."""

import json
import os
import shutil
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

from bugsmith.agent import Agent
from bugsmith.evaluate import (ClientFactory, RunSpec, classify_failure, load_tasks, make_patch,
                               parse_unittest_counts, reset_repo, run_benchmark)
from bugsmith.llm import LLMResponse, ScriptedClient
from bugsmith.strategies import SolveConfig, Solver, _restore, _snapshot
from bugsmith.tools import READ_ONLY_TOOLS, Workspace


class RecordingClient(ScriptedClient):
    """Scripted client that also records the prompts it was sent."""

    def __init__(self, script):
        super().__init__(script)
        self.seen = []

    def chat(self, messages, tools):
        self.seen.append(messages)
        return super().chat(messages, tools)


def make_repo(tmp: Path) -> Path:
    (tmp / "pkg").mkdir(parents=True)
    (tmp / "pkg" / "__init__.py").write_text("")
    (tmp / "pkg" / "mod.py").write_text("def add(a, b):\n    return a - b\n")
    (tmp / "tests").mkdir()
    (tmp / "tests" / "__init__.py").write_text("")
    (tmp / "tests" / "test_mod.py").write_text(
        "import unittest\nfrom pkg.mod import add\n\nclass T(unittest.TestCase):\n"
        "    def test_add(self):\n        self.assertEqual(add(2, 2), 4)\n")
    return tmp


FIX = ("replace_in_file", {"path": "pkg/mod.py", "old": "a - b", "new": "a + b"})


class StrategyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.orig = make_repo(self.tmp / "orig")
        self.ws_path = self.tmp / "ws"
        shutil.copytree(self.orig, self.ws_path)
        self.ws = Workspace(self.ws_path)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def solve(self, clients, **cfg):
        events = []
        solver = Solver(lambda role: clients[role].pop(0) if isinstance(clients[role], list) else clients[role],
                        SolveConfig(verbose=False, **cfg), on_event=events.append)
        res = solver.solve(self.ws, "add() subtracts", reset=lambda: reset_repo(self.orig, self.ws_path),
                           diff_fn=lambda: make_patch(self.orig, self.ws_path))
        return res, events

    def test_planner_cannot_edit(self):
        planner = RecordingClient([FIX, ("submit_plan", {"plan": "change - to +"})])
        r = Agent(planner, verbose=False, role="planner", tools=READ_ONLY_TOOLS,
                  terminal_tools=[__import__("bugsmith.agent", fromlist=["SUBMIT_PLAN"]).SUBMIT_PLAN]).run(self.ws, "x")
        self.assertIn("not available to the planner", r.trajectory[0]["output"])
        self.assertEqual(r.final_args, {"plan": "change - to +"})
        self.assertIn("a - b", (self.ws_path / "pkg/mod.py").read_text())

    def test_team_review_loop(self):
        coder1 = ScriptedClient([("finish", {"summary": "nothing"})])
        coder2 = RecordingClient([FIX, ("run_tests", {}), ("finish", {"summary": "fixed"})])
        rev1 = ScriptedClient([("run_tests", {}), ("submit_review", {"verdict": "request_changes", "feedback": "tests fail"})])
        rev2 = ScriptedClient([("submit_review", {"verdict": "approve", "feedback": "good"})])
        clients = {"planner": ScriptedClient([("submit_plan", {"plan": "use +"})]),
                   "coder": [coder1, coder2], "reviewer": [rev1, rev2]}
        res, events = self.solve(clients, strategy="team", review_rounds=2)
        self.assertTrue(res.accepted)
        self.assertEqual(res.files_changed, ["pkg/mod.py"])
        verdicts = [e["verdict"] for e in events if e.get("type") == "review"]
        self.assertEqual(verdicts, ["request_changes", "approve"])
        second_prompt = coder2.seen[0][1]["content"]
        self.assertIn("tests fail", second_prompt)       # reviewer feedback reaches the coder
        self.assertIn("use +", second_prompt)            # and so does the plan
        roles = {t["role"] for t in res.trajectory}
        self.assertEqual(roles, {"planner", "coder", "reviewer"})

    def test_reflexion_retries_with_lessons(self):
        first = ScriptedClient([("finish", {"summary": "gave up"})])
        second = RecordingClient([FIX, ("finish", {"summary": "fixed"})])
        coach = mock.Mock()
        coach.chat.return_value = LLMResponse(content="- you never edited pkg/mod.py", tool_calls=[], cost=0.01)
        res, events = self.solve({"solo": [first, second], "coach": coach}, attempts=3)
        self.assertEqual(res.attempts_used, 2)
        self.assertTrue(res.accepted)
        self.assertIn("you never edited pkg/mod.py", second.seen[0][1]["content"])
        self.assertAlmostEqual(res.cost, 0.01)
        self.assertEqual([e["type"] for e in events if e["type"] in ("attempt", "lessons")],
                         ["attempt", "lessons", "attempt"])

    def test_website_retries_once_when_the_tests_still_fail(self):
        wrong = ScriptedClient([("replace_in_file", {"path": "pkg/mod.py", "old": "a - b", "new": "a // b"}),
                                ("finish", {"summary": "fixed?"})])
        right = ScriptedClient([FIX, ("finish", {"summary": "fixed"})])
        coach = mock.Mock()
        coach.chat.return_value = LLMResponse(content="- 2 // 2 is 1, not 4", tool_calls=[], cost=0)
        res, _ = self.solve({"solo": [wrong, right], "coach": coach}, attempts=2, retry_only_if_tests_fail=True)
        self.assertEqual(res.attempts_used, 2)
        self.assertTrue(res.accepted)

    def test_website_does_not_retry_without_a_failing_test_signal(self):
        (self.ws_path / "tests" / "test_mod.py").unlink()
        (self.orig / "tests" / "test_mod.py").unlink()
        quiet = ScriptedClient([("finish", {"summary": "nothing to do"})])
        res, _ = self.solve({"solo": [quiet, ScriptedClient([FIX])], "coach": mock.Mock()}, attempts=2, retry_only_if_tests_fail=True)
        self.assertEqual(res.attempts_used, 1)   # nothing changed and no tests: no second guess at the user's expense

    def test_best_attempt_is_kept(self):
        good = ScriptedClient([FIX])  # fixes but runs out of steps (never calls finish)
        bad = ScriptedClient([("write_file", {"path": "pkg/mod.py", "content": "def add(a, b):\n    return 0\n"}),
                              ("finish", {"summary": "done"})])
        coach = ScriptedClient([])
        res, _ = self.solve({"solo": [good, bad], "coach": coach}, attempts=2, max_steps=1)
        self.assertEqual(res.chosen_attempt, 1)
        self.assertIn("a + b", (self.ws_path / "pkg/mod.py").read_text())

    def test_snapshot_restore(self):
        snap = _snapshot(self.ws_path)
        (self.ws_path / "pkg" / "new.py").write_text("x = 1\n")
        (self.ws_path / "pkg" / "mod.py").write_text("broken")
        _restore(self.ws_path, snap)
        self.assertFalse((self.ws_path / "pkg" / "new.py").exists())
        self.assertIn("a - b", (self.ws_path / "pkg/mod.py").read_text())


class GradingDetails(unittest.TestCase):
    def test_parse_counts(self):
        self.assertEqual(parse_unittest_counts("Ran 8 tests in 0.1s\n\nFAILED (failures=2, errors=1)", 8), 5)
        self.assertEqual(parse_unittest_counts("Ran 8 tests in 0.1s\n\nOK", 8), 8)
        self.assertEqual(parse_unittest_counts("Ran 1 test\nFAILED (errors=1)", 8), 0)  # import error

    def test_classify(self):
        base = {"resolved": False, "patch": "x", "error": "", "visible_passed": True, "hidden_tests_passed": 3}
        self.assertEqual(classify_failure({**base, "resolved": True}, 1), "resolved")
        self.assertEqual(classify_failure({**base, "patch": ""}, 1), "no_change")
        self.assertEqual(classify_failure({**base, "patch": "", "error": "HTTP 401"}, 1), "api_error")
        self.assertEqual(classify_failure({**base, "visible_passed": False}, 1), "broke_existing_tests")
        self.assertEqual(classify_failure(base, 1), "partial_fix")
        self.assertEqual(classify_failure(base, 3), "wrong_fix")

    def test_every_task_has_assets(self):
        tasks = load_tasks()
        self.assertGreaterEqual(len(tasks), 15)
        for t in tasks:
            self.assertTrue((t.path / "issue.md").exists())
            self.assertTrue(any((t.path / "solution").rglob("*.py")), t.id)
            self.assertGreater(t.hidden_test_count, 3, t.id)


class BenchmarkRun(unittest.TestCase):
    def test_parallel_and_resume(self):
        tasks = load_tasks(["lru_cache_recency", "token_bucket", "eventbus_once"])
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "run"
            with mock.patch("bugsmith.evaluate.say"):
                rows = run_benchmark([RunSpec("mock/oracle"), RunSpec("mock/noop")], tasks, out,
                                     SolveConfig(verbose=False), workers=3)
            self.assertEqual(len(rows), 6)
            self.assertEqual([r["task"] for r in rows[:3]], [t.id for t in tasks])  # stable order
            self.assertEqual(sum(r["resolved"] for r in rows), 3)
            self.assertTrue((out / "report.html").exists())
            made = []

            def factory(*a, **k):
                made.append(a)
                return ClientFactory(*a, **k)
            with mock.patch("bugsmith.evaluate.say"):
                rows2 = run_benchmark([RunSpec("mock/oracle"), RunSpec("mock/noop")], tasks, out,
                                      SolveConfig(verbose=False), resume=True, factory=factory)
            self.assertEqual(made, [])  # everything was resumed from disk
            self.assertEqual(len(rows2), 6)


class ServerTest(unittest.TestCase):
    def test_live_run_over_http(self):
        from http.server import ThreadingHTTPServer
        from bugsmith import server
        with tempfile.TemporaryDirectory() as tmp:
            server.Handler.state = server.State(Path(tmp))
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            base = f"http://127.0.0.1:{httpd.server_port}"
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                body = json.dumps({"models": "mock/oracle", "tasks": ["lru_cache_recency"], "workers": 1}).encode()
                req = urllib.request.Request(base + "/api/start", data=body, method="POST",
                                             headers={"Content-Type": "application/json"})
                with mock.patch("bugsmith.evaluate.say"):
                    name = json.loads(opener.open(req).read())["name"]
                    types = []
                    for line in opener.open(base + f"/api/live/{name}", timeout=60):
                        line = line.decode().strip()
                        if line.startswith("data:"):
                            ev = json.loads(line[5:])
                            types.append(ev.get("type"))
                            if ev.get("type", "").startswith("run_"):
                                break
                self.assertIn("tool", types)
                self.assertIn("done", types)
                self.assertEqual(types[-1], "run_finished")
                runs = json.loads(opener.open(base + "/api/runs").read())
                self.assertEqual(runs[0]["summary"][0]["rate"], 100.0)
                evil = urllib.request.Request(base + "/api/start", data=body, method="POST",
                                              headers={"Content-Type": "application/json", "Origin": "http://evil.example"})
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    opener.open(evil)
                self.assertEqual(ctx.exception.code, 403)
                with mock.patch.dict(os.environ, {"OPENROUTER_API_KEY": ""}):
                    real = urllib.request.Request(base + "/api/start", method="POST",
                                                  data=json.dumps({"models": "some/model"}).encode(),
                                                  headers={"Content-Type": "application/json"})
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        opener.open(real)
                    self.assertEqual(ctx.exception.code, 400)
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
