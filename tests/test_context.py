import tempfile
import unittest
from pathlib import Path

from bugsmith.context import project_context, python_lines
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

    def test_find_tests_anywhere(self):
        self.assertEqual(find_tests(make({"tests/test_a.py": ""})), "tests")
        self.assertEqual(find_tests(make({"app.py": "", "test_app.py": ""})), ".")
        self.assertIsNone(find_tests(make({"app.py": "", "venv/test_x.py": ""})))


if __name__ == "__main__":
    unittest.main()
