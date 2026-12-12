"""Offline tests for the agent harness. Run: python -m unittest discover -s tests"""

import shutil
import tempfile
import unittest
from pathlib import Path

from bugsmith.agent import Agent, compact_history
from bugsmith.evaluate import grade, load_tasks, make_patch, oracle_script
from bugsmith.llm import LLMResponse, ScriptedClient, _parse_tool_calls
from bugsmith.tools import Workspace


class WorkspaceTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "pkg").mkdir()
        (self.tmp / "pkg" / "__init__.py").write_text("")
        (self.tmp / "pkg" / "mod.py").write_text("def add(a, b):\n    return a - b\n")
        (self.tmp / "tests").mkdir()
        (self.tmp / "tests" / "__init__.py").write_text("")
        (self.tmp / "tests" / "test_mod.py").write_text(
            "import unittest\nfrom pkg.mod import add\n\n"
            "class T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 2), 4)\n")
        self.ws = Workspace(self.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)


class TestTools(WorkspaceTestCase):
    def test_path_traversal_blocked(self):
        self.assertIn("outside the repository", self.ws.dispatch("read_file", {"path": "../../etc/passwd"}))
        self.assertIn("outside the repository", self.ws.dispatch("write_file", {"path": "../evil.py", "content": "x"}))

    def test_tests_are_read_only(self):
        out = self.ws.dispatch("write_file", {"path": "tests/test_mod.py", "content": "pass"})
        self.assertIn("read-only", out)
        out = self.ws.dispatch("replace_in_file", {"path": "tests/test_mod.py", "old": "4", "new": "0"})
        self.assertIn("read-only", out)

    def test_replace_requires_unique_match(self):
        (self.tmp / "pkg" / "dup.py").write_text("x = 1\nx = 1\n")
        self.assertIn("appears 2 times", self.ws.dispatch("replace_in_file", {"path": "pkg/dup.py", "old": "x = 1", "new": "y"}))
        self.assertIn("not found", self.ws.dispatch("replace_in_file", {"path": "pkg/dup.py", "old": "zzz", "new": "y"}))

    def test_fix_and_run_tests(self):
        self.assertIn("TESTS FAILED", self.ws.dispatch("run_tests", {}))
        self.ws.dispatch("replace_in_file", {"path": "pkg/mod.py", "old": "a - b", "new": "a + b"})
        self.assertIn("ALL TESTS PASSED", self.ws.dispatch("run_tests", {}))
        self.assertEqual(self.ws.files_changed, {"pkg/mod.py"})

    def test_read_and_search(self):
        self.assertIn("   2 |     return a - b", self.ws.dispatch("read_file", {"path": "pkg/mod.py"}))
        self.assertIn("pkg/mod.py:2:", self.ws.dispatch("search_code", {"pattern": r"return\s+a"}))
        self.assertIn("invalid regex", self.ws.dispatch("search_code", {"pattern": "("}))

    def test_run_python_and_timeout(self):
        self.assertIn("-1", self.ws.dispatch("run_python", {"code": "from pkg.mod import add; print(add(1, 2))"}))

    def test_bad_tool_and_bad_args(self):
        self.assertIn("unknown tool", self.ws.dispatch("rm_rf", {}))
        self.assertIn("bad arguments", self.ws.dispatch("read_file", {"nope": 1}))
        self.assertIn("not valid JSON", self.ws.dispatch("read_file", {"_invalid": "{oops"}))

    def test_infinite_loop_is_killed(self):
        (self.tmp / "pkg" / "mod.py").write_text("def add(a, b):\n    while True:\n        pass\n")
        self.ws.test_timeout = 3
        self.assertIn("TIMEOUT", self.ws.dispatch("run_tests", {}))


class TestAgentLoop(WorkspaceTestCase):
    def test_scripted_fix(self):
        client = ScriptedClient([
            ("read_file", {"path": "pkg/mod.py"}),
            ("replace_in_file", {"path": "pkg/mod.py", "old": "a - b", "new": "a + b"}),
            ("run_tests", {}),
            ("finish", {"summary": "add() subtracted instead of adding."}),
        ])
        result = Agent(client, verbose=False).run(self.ws, "add(2, 2) returns 0")
        self.assertTrue(result.finished)
        self.assertEqual(result.steps, 4)
        self.assertEqual(result.files_changed, ["pkg/mod.py"])
        self.assertEqual(result.prompt_tokens, 400)

    def test_finish_refused_while_an_edited_file_does_not_parse(self):
        client = ScriptedClient([
            ("replace_in_file", {"path": "pkg/mod.py", "old": "return a - b", "new": "return (a + b"}),
            ("finish", {"summary": "done too early"}),
            ("replace_in_file", {"path": "pkg/mod.py", "old": "return (a + b", "new": "return a + b"}),
            ("finish", {"summary": "add() subtracted instead of adding."}),
        ])
        result = Agent(client, verbose=False).run(self.ws, "add(2, 2) returns 0")
        self.assertTrue(result.finished)
        self.assertEqual(result.steps, 4)
        refusal = result.trajectory[1]["output"]
        self.assertIn("NOT FINISHED", refusal)
        self.assertIn("pkg/mod.py, line", refusal)
        self.assertEqual(result.summary, "add() subtracted instead of adding.")

    def test_finish_refusals_are_limited(self):
        client = ScriptedClient([("replace_in_file", {"path": "pkg/mod.py", "old": "return a - b", "new": "return (a"})]
                                + [("finish", {"summary": "s"})] * 5)
        result = Agent(client, verbose=False).run(self.ws, "x")
        self.assertTrue(result.finished)   # after two refusals the agent may stop; the result says it did not pass
        self.assertEqual(result.steps, 4)

    def test_step_limit(self):
        client = ScriptedClient([("list_files", {})] * 100)
        result = Agent(client, max_steps=5, verbose=False).run(self.ws, "x")
        self.assertFalse(result.finished)
        self.assertEqual(result.steps, 5)

    def test_nudges_model_that_stops_using_tools(self):
        class Chatty:
            model = "chatty"

            def chat(self, messages, tools):
                return LLMResponse(content="I think the bug is in add.", tool_calls=[])
        result = Agent(Chatty(), verbose=False).run(self.ws, "x")
        self.assertFalse(result.finished)
        self.assertEqual(result.error, "model stopped calling tools")

    def test_llm_exception_is_reported(self):
        class Broken:
            model = "broken"

            def chat(self, messages, tools):
                raise RuntimeError("rate limited")
        result = Agent(Broken(), verbose=False).run(self.ws, "x")
        self.assertIn("rate limited", result.error)


class TestHelpers(unittest.TestCase):
    def test_compact_history(self):
        msgs = [{"role": "tool", "content": "x" * 1000} for _ in range(10)]
        compact_history(msgs, keep_last=3, max_chars=50)
        self.assertTrue(all(m["content"].startswith("[compacted]") for m in msgs[:7]))
        self.assertTrue(all(len(m["content"]) == 1000 for m in msgs[7:]))

    def test_parse_tool_calls(self):
        msg = {"tool_calls": [
            {"id": "1", "function": {"name": "read_file", "arguments": '{"path": "a.py"}'}},
            {"id": "2", "function": {"name": "run_tests", "arguments": "not json"}},
        ]}
        calls = _parse_tool_calls(msg)
        self.assertEqual(calls[0].arguments, {"path": "a.py"})
        self.assertIn("_invalid", calls[1].arguments)


class TestGrading(unittest.TestCase):
    def test_tampered_tests_are_restored(self):
        task = load_tasks(["lru_cache_recency"])[0]
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            shutil.copytree(task.repo, ws)
            # a cheating agent deletes the tests: grading must still use the originals + hidden tests
            shutil.rmtree(ws / "tests")
            (ws / "tests").mkdir()
            result = grade(task, ws)
            self.assertFalse(result["resolved"])
            self.assertTrue(result["visible_passed"])
            self.assertFalse(result["hidden_passed"])

    def test_oracle_resolves_and_patch_is_produced(self):
        task = load_tasks(["token_bucket"])[0]
        with tempfile.TemporaryDirectory() as tmp:
            ws_path = Path(tmp) / "ws"
            shutil.copytree(task.repo, ws_path)
            Agent(ScriptedClient(oracle_script(task)), verbose=False).run(Workspace(ws_path), task.issue)
            patch = make_patch(task.repo, ws_path)
            self.assertIn("+        self.last = now", patch)
            self.assertTrue(grade(task, ws_path)["resolved"])


if __name__ == "__main__":
    unittest.main()
