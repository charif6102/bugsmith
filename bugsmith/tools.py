"""The agent's tools and the sandboxed workspace they operate on.

Every path is resolved inside the workspace root, so the model can never read
or write outside the copy of the repo it was given. Test files are read-only:
the agent has to fix the code, not the tests.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable

MAX_OUTPUT_CHARS = 6000
PROTECTED_DIRS = ("tests", "_hidden")
IGNORED_DIRS = {"__pycache__", ".git", ".pytest_cache", "_hidden"}


class ToolError(Exception):
    pass


def truncate(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    half = limit // 2
    return f"{text[:half]}\n\n... [{len(text) - limit} characters truncated] ...\n\n{text[-half:]}"


def _limit_resources() -> None:  # pragma: no cover - only runs in the child
    """POSIX only: cap memory and CPU of test runs so a bad patch can't hang the PC."""
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
        mem = 1024 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
    except Exception:
        pass


def run_unittest(root: Path, start_dir: str, timeout: int = 60, pattern: str = "test*.py") -> tuple[bool, str]:
    """Run ``python -m unittest discover`` in a subprocess. Returns (passed, output)."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    cmd = [sys.executable, "-m", "unittest", "discover", "-s", start_dir, "-t", ".", "-p", pattern]
    kwargs: dict[str, Any] = dict(cwd=root, env=env, capture_output=True, text=True, timeout=timeout)
    if os.name == "posix":
        kwargs["preexec_fn"] = _limit_resources
    try:
        proc = subprocess.run(cmd, **kwargs)
    except subprocess.TimeoutExpired:
        return False, f"TIMEOUT: tests did not finish within {timeout}s (infinite loop?)"
    output = (proc.stdout + proc.stderr).strip()
    return proc.returncode == 0, output


def find_tests(root: Path) -> str | None:
    """Where unittest should look: ``tests/`` when it exists, else the project root if it has test files."""
    if (root / "tests").is_dir():
        return "tests"
    for f in root.rglob("test*.py"):
        if not any(part in IGNORED_DIRS or part in {"venv", ".venv", "env", "node_modules"} for part in f.relative_to(root).parts):
            return "."
    return None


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
        if not rel.endswith(".py"):
            raise ToolError("only .py files can be edited")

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
        files = [base] if base.is_file() else sorted(base.rglob("*.py"))
        for fp in files:
            if any(part in IGNORED_DIRS for part in fp.relative_to(self.root).parts):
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
        start = find_tests(self.root)
        if start is None:
            return "This project has no tests (no tests/ folder or test*.py files). Check your change with run_python."
        passed, output = run_unittest(self.root, start, self.test_timeout)
        status = "ALL TESTS PASSED" if passed else "TESTS FAILED"
        return f"{status}\n{truncate(output)}"

    def run_python(self, code: str) -> str:
        """Run a short Python snippet in the repo (to reproduce a bug)."""
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        kwargs: dict[str, Any] = dict(cwd=self.root, env=env, capture_output=True, text=True, timeout=20)
        if os.name == "posix":
            kwargs["preexec_fn"] = _limit_resources
        try:
            proc = subprocess.run([sys.executable, "-c", code], **kwargs)
        except subprocess.TimeoutExpired:
            return "TIMEOUT after 20s"
        out = (proc.stdout + proc.stderr).strip() or "(no output)"
        return truncate(f"exit code {proc.returncode}\n{out}")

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
            "run_python": self.run_python, "finish": self.finish,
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
    _tool("run_tests", "Run the repository's test-suite (python -m unittest).", {}, []),
    _tool("finish", "Call when the bug is fixed and verified. Give a short summary of the root cause and fix.",
          {"summary": {"type": "string"}}, ["summary"]),
]

SCHEMAS_BY_NAME = {t["function"]["name"]: t for t in TOOL_SCHEMAS}
READ_ONLY_TOOLS = ["list_files", "read_file", "search_code", "run_python", "run_tests"]
EDIT_TOOLS = READ_ONLY_TOOLS + ["replace_in_file", "write_file"]
