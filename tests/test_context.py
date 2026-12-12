import tempfile
import unittest
from pathlib import Path

from bugsmith.context import code_lines, project_context, python_lines
from bugsmith.tools import find_tests


def make(files: dict[str, str]) -> Path:
    root = Path(tempfile.mkdtemp())
    for rel, text in files.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    return root


class ContextTest(unittest.TestCase):
    def test_relevant_files_first_and_budget_respected(self):
        root = make({
            "shop/cart.py": "def total(items):\n    return sum(items)\n",
            "shop/big.py": "x = 1\n" * 5000,
            "venv/lib.py": "junk = 1\n",
            "README.md": "hello\n",
        })
        ctx = project_context(root, "total() in cart.py ignores discounts", budget=2_000)
        self.assertIn('<file path="shop/cart.py">', ctx)
        self.assertNotIn('<file path="shop/big.py">', ctx)       # over budget
        self.assertIn("shop/big.py  (5000 lines)  [not shown: use read_file]", ctx)
        self.assertNotIn("venv/lib.py", ctx)                     # environments are skipped

    def test_python_lines_counts_code_only(self):
        root = make({"a.py": "x = 1\n\n\ny = 2\n", "notes.txt": "a\nb\nc\n", "venv/x.py": "z = 1\n"})
        self.assertEqual(python_lines(root), 2)

    def test_code_lines_include_javascript_and_typescript(self):
        root = make({"a.py": "x = 1\n", "b.js": "const y = 2;\n\n", "c.ts": "let z: number = 3;\n", "d.md": "text\n"})
        self.assertEqual(code_lines(root), 3)

    def test_pytest_style_tests_are_really_run(self):
        from unittest import mock
        from bugsmith import tools
        files = {"calc.py": "def add(a, b):\n    return a - b\n",
                 "tests/test_calc.py": "from calc import add\n\ndef test_add():\n    assert add(2, 2) == 4\n\n"
                                       "def test_needs_fixture(tmp_path):\n    pass\n",
                 "tests/test_empty.py": "# no tests here\n"}
        root = make(files)
        # the built-in runner, as on a server without pytest
        with mock.patch.object(tools.sandbox, "run", wraps=tools.sandbox.run) as run:
            run.side_effect = lambda r, a, t: (tools.sandbox.Ran(1, "No module named pytest") if a == ["-c", "import pytest"]
                                               else tools.sandbox.run_program(r, "python", a, t))
            self.assertEqual(tools.run_project_tests(root, 60)[:2], (True, False))   # the bug is caught
            (root / "calc.py").write_text("def add(a, b):\n    return a + b\n")
            has, ok, out = tools.run_project_tests(root, 60)
        self.assertEqual((has, ok), (True, True))
        self.assertIn("1 passed, 0 failed, 1 skipped", out)

    def test_test_files_without_tests_count_as_no_tests(self):
        from bugsmith.tools import run_project_tests
        root = make({"app.py": "x = 1\n", "test_app.py": "import app\n"})
        self.assertEqual(run_project_tests(root, 60)[0], False)

    def test_find_tests_anywhere(self):
        self.assertEqual(find_tests(make({"tests/test_a.py": ""})), "tests")
        self.assertEqual(find_tests(make({"app.py": "", "test_app.py": ""})), ".")
        self.assertIsNone(find_tests(make({"app.py": "", "venv/test_x.py": ""})))


if __name__ == "__main__":
    unittest.main()


@unittest.skipUnless(__import__("shutil").which("node"), "needs Node.js")
class JavaScriptProjectTest(unittest.TestCase):
    def test_node_tests_run_and_report(self):
        from bugsmith.tools import find_js_tests, run_project_tests
        root = make({"package.json": '{"type":"module"}', "cart.js": "export const total = (xs) => xs.reduce((s, x) => s + x, 0);\n",
                     "test/cart.test.js": 'import { test } from "node:test";\nimport assert from "node:assert/strict";\n'
                                          'import { total } from "../cart.js";\ntest("t", () => assert.equal(total([1, 2]), 3));\n',
                     "node_modules/x/x.test.js": "throw 1"})
        self.assertEqual(find_js_tests(root), ["test/cart.test.js"])
        self.assertEqual(run_project_tests(root, 60)[:2], (True, True))
        (root / "cart.js").write_text("export const total = (xs) => 0;\n")
        self.assertEqual(run_project_tests(root, 60)[:2], (True, False))

    def test_agent_can_edit_and_search_javascript_but_not_binaries(self):
        from bugsmith.tools import Workspace
        root = make({"src/cart.ts": "export const total = 0;\n", "node_modules/x/i.js": "const total = 1;\n", "logo.png": "x"})
        ws = Workspace(root)
        self.assertIn("src/cart.ts:1", ws.dispatch("search_code", {"pattern": "total"}))
        self.assertNotIn("node_modules", ws.dispatch("search_code", {"pattern": "total"}))
        self.assertNotIn("ERROR", ws.dispatch("replace_in_file", {"path": "src/cart.ts", "old": "= 0", "new": "= 1"}))
        self.assertIn("cannot be edited", ws.dispatch("write_file", {"path": "logo.png", "content": "y"}))

    def test_run_node_checks_javascript_by_hand(self):
        from bugsmith.tools import Workspace
        root = make({"package.json": '{"type":"module"}', "src/f.js": "export const double = (x) => x * 2;\n"})
        out = Workspace(root).dispatch("run_node", {"code": "import { double } from './src/f.js'; console.log(double(21));"})
        self.assertIn("exit code 0\n42", out)

    def test_finish_refused_for_broken_javascript(self):
        from bugsmith.agent import syntax_errors
        from bugsmith.tools import Workspace
        root = make({"a.js": "function f( {\n"})
        problems = syntax_errors(Workspace(root), {"a.js"})
        self.assertEqual(len(problems), 1)
        self.assertIn("a.js", problems[0])
        (root / "a.js").write_text("function f() {}\n")
        self.assertEqual(syntax_errors(Workspace(root), {"a.js"}), [])

