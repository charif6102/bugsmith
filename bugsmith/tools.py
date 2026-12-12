"""The agent's tools and the sandboxed workspace they operate on.

Every path is resolved inside the workspace root, so the model can never read
or write outside the copy of the repo it was given. Test files are read-only:
the agent has to fix the code, not the tests.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any
from collections.abc import Callable

from . import sandbox

MAX_OUTPUT_CHARS = 6000
# Files the agent may edit and search: source code (Python, JavaScript, TypeScript) and the text files that go with it
EDITABLE = (".py", ".pyi", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".json", ".md", ".txt", ".toml",
            ".cfg", ".ini", ".yaml", ".yml", ".html", ".css", ".csv")
SEARCH_SKIP = {"node_modules", "dist", "build", ".next", "coverage", ".venv", "venv"}


def source_files(root: Path) -> list[Path]:
    """Files the agent may change, outside tests, hidden tests and tool folders: what diffs and snapshots cover."""
    out = []
    for p in root.rglob("*"):
        if not p.is_file() or p.suffix not in EDITABLE:
            continue
        rel = p.relative_to(root)
        if rel.parts[0] in ("tests", "_hidden") or any(x in SEARCH_SKIP or x == "__pycache__" for x in rel.parts):
            continue
        out.append(p)
    return out
PROTECTED_DIRS = ("tests", "_hidden")
IGNORED_DIRS = {"__pycache__", ".git", ".pytest_cache", "_hidden"}


class ToolError(Exception):
    pass


def truncate(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    half = limit // 2
    return f"{text[:half]}\n\n... [{len(text) - limit} characters truncated] ...\n\n{text[-half:]}"


def run_unittest(root: Path, start_dir: str, timeout: int = 60, pattern: str = "test*.py") -> tuple[bool, str]:
    """Run ``python -m unittest discover`` (in the sandbox when available). Returns (passed, output)."""
    # A tests/ folder without __init__.py (common in projects that use pytest) is not a package:
    # discover it as its own top level. "python -m" keeps the project root importable either way.
    top = "." if start_dir == "." or (root / start_dir / "__init__.py").exists() else start_dir
    ran = sandbox.run(root, ["-m", "unittest", "discover", "-s", start_dir, "-t", top, "-p", pattern], timeout)
    if ran.timed_out:
        return False, f"TIMEOUT: tests did not finish within {timeout}s (infinite loop?)"
    return ran.returncode == 0, ran.output


# Runs a project's Python tests without needing pytest: unittest classes and pytest-style test functions
# (functions without arguments; ones that need pytest fixtures are skipped). Exit codes follow pytest:
# 0 passed, 1 failed, 5 no tests ran. Passed to "python -c" with the folder to search as argument.
PY_TEST_RUNNER = r"""
import importlib, importlib.util, inspect, pathlib, sys, traceback, unittest
root = pathlib.Path('.').resolve()
sys.path.insert(0, str(root))
start = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')
skip = {'venv', '.venv', 'env', 'node_modules', '__pycache__', '.git', '_hidden'}
files = sorted(p for p in start.rglob('*.py')
               if (p.name.startswith('test') or p.name.endswith('_test.py')) and not skip & set(p.parts))
passed = failed = skipped = 0
for f in files:
    name = '.'.join(f.with_suffix('').parts)
    try:
        try:
            mod = importlib.import_module(name)
        except ImportError:
            spec = importlib.util.spec_from_file_location(name, f)
            mod = importlib.util.module_from_spec(spec)
            sys.modules[name] = mod
            spec.loader.exec_module(mod)
    except Exception:
        failed += 1
        print(f'ERROR importing {f}')
        traceback.print_exc()
        continue
    suite = unittest.defaultTestLoader.loadTestsFromModule(mod)
    if suite.countTestCases():
        r = unittest.TextTestRunner(stream=sys.stdout, verbosity=1).run(suite)
        bad = len(r.failures) + len(r.errors)
        failed += bad
        skipped += len(r.skipped)
        passed += r.testsRun - bad - len(r.skipped)
    for fname, fn in sorted(vars(mod).items()):
        if fname.startswith('test') and inspect.isfunction(fn) and fn.__module__ == mod.__name__:
            if inspect.signature(fn).parameters:
                skipped += 1
                print(f'SKIPPED {f}::{fname} (needs pytest fixtures)')
                continue
            try:
                fn()
                passed += 1
            except Exception:
                failed += 1
                print(f'FAILED {f}::{fname}')
                traceback.print_exc()
print(f'{passed} passed, {failed} failed, {skipped} skipped')
sys.exit(1 if failed else 5 if passed == 0 else 0)
"""


def run_python_tests(root: Path, start_dir: str, timeout: int = 60) -> tuple[bool, bool, str]:
    """A project's Python tests: with pytest when the project's Python has it, else the built-in runner.
    Returns (tests_ran, passed, output)."""
    has_pytest = sandbox.run(root, ["-c", "import pytest"], 20).returncode == 0
    args = ["-m", "pytest", "-q", "-p", "no:cacheprovider", start_dir] if has_pytest else ["-c", PY_TEST_RUNNER, start_dir]
    ran = sandbox.run(root, args, timeout)
    if ran.timed_out:
        return True, False, f"TIMEOUT: tests did not finish within {timeout}s (infinite loop?)"
    if ran.returncode == 5:
        return False, True, ran.output   # test files, but no test in them
    return True, ran.returncode == 0, ran.output


def find_tests(root: Path) -> str | None:
    """Where unittest should look: ``tests/`` when it exists, else the project root if it has test files."""
    if (root / "tests").is_dir():
        return "tests"
    for f in root.rglob("test*.py"):
        if not any(part in IGNORED_DIRS or part in {"venv", ".venv", "env", "node_modules"} for part in f.relative_to(root).parts):
            return "."
    return None


JS_SOURCE = (".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx")
_JS_TEST = re.compile(r"(^|/)(test|tests)/.*\.(c|m)?[jt]s$|(^|/)[^/]*[._-]test\.(c|m)?[jt]s$|(^|/)test[._-][^/]*\.(c|m)?[jt]s$")


def find_js_tests(root: Path) -> list[str]:
    """JavaScript/TypeScript test files that Node's built-in runner (``node --test``) would pick up."""
    out = []
    for f in root.rglob("*"):
        rel = f.relative_to(root).as_posix()
        if f.is_file() and not any(p in IGNORED_DIRS or p in {"node_modules", "dist", "build"} for p in rel.split("/")) \
                and _JS_TEST.search(rel):
            out.append(rel)
    return sorted(out)


def run_project_tests(root: Path, timeout: int = 60) -> tuple[bool, bool, str]:
    """Runs the project's own tests, Python (unittest) or JavaScript (node --test).
    Returns (has_tests, passed, output)."""
    start = find_tests(root)
    if start is not None:
        ran, passed, output = run_python_tests(root, start, timeout)
        if ran:
            return True, passed, output
    js = find_js_tests(root)
    if js and sandbox.node_available():
        args = ["--test"]
        if any(f.endswith((".ts", ".mts", ".cts")) for f in js):
            args.insert(0, "--experimental-strip-types")  # Node 22.6+ runs TypeScript tests directly
        ran = sandbox.run_program(root, "node", [*args, *js], timeout)
        if ran.timed_out:
            return True, False, f"TIMEOUT: tests did not finish within {timeout}s (infinite loop?)"
        return True, ran.returncode == 0, ran.output
    return False, True, ""


class Workspace:
    def __init__(self, root: str | Path, test_timeout: int = 60):
        self.root = Path(root).resolve()
        self.test_timeout = test_timeout
        self.files_changed: set[str] = set()
        self.finished = False
        self.summary = ""

    # ---------- path safety ----------
    def _resolve(self, path: str) -> Path:
        if not isinstance(path, str) or not path.strip():
            raise ToolError("path must be a non-empty string")
        p = (self.root / path).resolve()
        if p != self.root and self.root not in p.parents:
            raise ToolError(f"path '{path}' is outside the repository")
        return p

    def _rel(self, p: Path) -> str:
        return p.relative_to(self.root).as_posix()

    def _check_writable(self, p: Path) -> None:
        rel = self._rel(p)
        if rel.split("/")[0] in PROTECTED_DIRS:
            raise ToolError("tests are read-only: fix the source code, not the tests")
        if not rel.endswith(EDITABLE):
            raise ToolError(f"this kind of file cannot be edited (allowed: {', '.join(EDITABLE)})")

    # ---------- tools ----------
    def list_files(self, path: str = ".") -> str:
        base = self._resolve(path)
        if not base.is_dir():
            raise ToolError(f"'{path}' is not a directory")
        out = []
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS)
            for name in sorted(filenames):
                fp = Path(dirpath) / name
                if fp.suffix in (".pyc",):
                    continue
                with fp.open(encoding="utf-8", errors="replace") as fh:
                    n_lines = sum(1 for _ in fh)
                out.append(f"{self._rel(fp)}  ({n_lines} lines)")
        return "\n".join(out) or "(empty)"

    def read_file(self, path: str, start_line: int = 1, end_line: int | None = None) -> str:
        p = self._resolve(path)
        if not p.is_file():
            raise ToolError(f"file '{path}' does not exist")
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        start = max(1, int(start_line))
        end = len(lines) if end_line is None else min(len(lines), int(end_line))
        body = "\n".join(f"{i:4d} | {lines[i - 1]}" for i in range(start, end + 1))
        return truncate(f"{self._rel(p)} (lines {start}-{end} of {len(lines)})\n{body}")

    def search_code(self, pattern: str, path: str = ".") -> str:
        try:
            rx = re.compile(pattern)
        except re.error as e:
            raise ToolError(f"invalid regex: {e}")
        base = self._resolve(path)
        hits = []
        files = [base] if base.is_file() else sorted(f for f in base.rglob("*") if f.is_file() and f.suffix in EDITABLE)
        for fp in files:
            if any(part in IGNORED_DIRS or part in SEARCH_SKIP for part in fp.relative_to(self.root).parts):
                continue
            for i, line in enumerate(fp.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                if rx.search(line):
                    hits.append(f"{self._rel(fp)}:{i}: {line.strip()}")
        if not hits:
            return "no matches"
        return truncate("\n".join(hits[:200]) + ("\n... (more than 200 matches)" if len(hits) > 200 else ""))

    def replace_in_file(self, path: str, old: str, new: str) -> str:
        p = self._resolve(path)
        self._check_writable(p)
        if not p.is_file():
            raise ToolError(f"file '{path}' does not exist (use write_file to create it)")
        text = p.read_text(encoding="utf-8")
        count = text.count(old)
        if count == 0:
            raise ToolError("`old` text not found. Re-read the file and copy the exact text, "
                            "including indentation.")
        if count > 1:
            raise ToolError(f"`old` text appears {count} times; include more surrounding lines "
                            "so it is unique.")
        p.write_text(text.replace(old, new, 1), encoding="utf-8")
        self.files_changed.add(self._rel(p))
        return f"Edited {self._rel(p)}."

    def write_file(self, path: str, content: str) -> str:
        p = self._resolve(path)
        self._check_writable(p)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        self.files_changed.add(self._rel(p))
        return f"Wrote {self._rel(p)} ({len(content.splitlines())} lines)."

    def run_tests(self) -> str:
        has_tests, passed, output = run_project_tests(self.root, self.test_timeout)
        if not has_tests:
            return ("This project has no tests that can run here (Python: a tests/ folder or test*.py files; "
                    "JavaScript/TypeScript: *.test.js files for node --test). Check your change with run_python.")
        status = "ALL TESTS PASSED" if passed else "TESTS FAILED"
        return f"{status}\n{truncate(output)}"

    def run_python(self, code: str) -> str:
        """Run a short Python snippet in the repo (to reproduce a bug), in the sandbox when available."""
        ran = sandbox.run(self.root, ["-c", code], 20)
        if ran.timed_out:
            return "TIMEOUT after 20s"
        return truncate(f"exit code {ran.returncode}\n{ran.output or '(no output)'}")

    def run_node(self, code: str) -> str:
        """Run a short JavaScript snippet (an ES module) in the repo, e.g. to check a fix by hand."""
        ran = sandbox.run_program(self.root, "node", ["--input-type=module", "-e", code], 20)
        if ran.timed_out:
            return "TIMEOUT after 20s"
        return truncate(f"exit code {ran.returncode}\n{ran.output or '(no output)'}")

    def finish(self, summary: str = "") -> str:
        self.finished = True
        self.summary = summary
        return "Finished."

    # ---------- dispatch ----------
    def dispatch(self, name: str, args: dict[str, Any]) -> str:
        fn: Callable[..., str] | None = {
            "list_files": self.list_files, "read_file": self.read_file,
            "search_code": self.search_code, "replace_in_file": self.replace_in_file,
            "write_file": self.write_file, "run_tests": self.run_tests,
            "run_python": self.run_python, "run_node": self.run_node, "finish": self.finish,
        }.get(name)
        if fn is None:
            return f"ERROR: unknown tool '{name}'. Available: {', '.join(t['function']['name'] for t in TOOL_SCHEMAS)}"
        if "_invalid" in args:
            return f"ERROR: your arguments were not valid JSON: {args['_invalid'][:300]}"
        try:
            return fn(**args)
        except ToolError as e:
            return f"ERROR: {e}"
        except TypeError as e:
            return f"ERROR: bad arguments for {name}: {e}"
        except Exception as e:  # never let a tool crash the agent loop
            return f"ERROR: {type(e).__name__}: {e}"


def _tool(name: str, description: str, properties: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "function", "function": {
        "name": name, "description": description,
        "parameters": {"type": "object", "properties": properties, "required": required}}}


TOOL_SCHEMAS = [
    _tool("list_files", "List all files in the repository (or a sub-directory) with line counts.",
          {"path": {"type": "string", "description": "Directory relative to the repo root. Default '.'"}}, []),
    _tool("read_file", "Read a file with line numbers. Optionally a line range.",
          {"path": {"type": "string"}, "start_line": {"type": "integer"}, "end_line": {"type": "integer"}},
          ["path"]),
    _tool("search_code", "Regex search over all .py files. Returns file:line: text.",
          {"pattern": {"type": "string", "description": "Python regular expression"},
           "path": {"type": "string", "description": "Optional file or directory to limit the search"}},
          ["pattern"]),
    _tool("replace_in_file", "Replace an exact, unique snippet of text in a source file. Preferred way to edit.",
          {"path": {"type": "string"}, "old": {"type": "string", "description": "Exact existing text"},
           "new": {"type": "string", "description": "Replacement text"}}, ["path", "old", "new"]),
    _tool("write_file", "Create or fully overwrite a source file.",
          {"path": {"type": "string"}, "content": {"type": "string"}}, ["path", "content"]),
    _tool("run_python", "Run a short Python snippet from the repo root, e.g. to reproduce the bug.",
          {"code": {"type": "string"}}, ["code"]),
    _tool("run_node", "Run a short JavaScript snippet (an ES module) from the repo root, e.g. "
          "import { f } from './src/f.js'; console.log(f(2)).", {"code": {"type": "string"}}, ["code"]),
    _tool("run_tests", "Run the project's tests (Python: unittest; JavaScript/TypeScript: node --test).", {}, []),
    _tool("finish", "Call when the bug is fixed and verified. Give a short summary of the root cause and fix.",
          {"summary": {"type": "string"}}, ["summary"]),
]

SCHEMAS_BY_NAME = {t["function"]["name"]: t for t in TOOL_SCHEMAS}
READ_ONLY_TOOLS = ["list_files", "read_file", "search_code", "run_python", "run_tests"]
EDIT_TOOLS = [*READ_ONLY_TOOLS, "replace_in_file", "write_file"]
WEB_EDIT_TOOLS = [*EDIT_TOOLS, "run_node"]  # the website's agent may also check JavaScript by hand
