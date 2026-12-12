"""Builds the project overview the website hands the AI up front.

Most of an agent's time on a small project goes on exploring: listing files, then reading them one
request at a time. Each request is a round trip to the model, often several seconds. Giving the
agent a map of the project and the full text of the most relevant files in its first message lets
it go straight to the change.
"""

from __future__ import annotations

import re
from pathlib import Path

SKIP_DIRS = {"__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
             ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "_hidden", ".next", ".turbo", "coverage"}
CODE = {".py", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"}
TEXT = CODE | {".pyi", ".txt", ".md", ".rst", ".toml", ".cfg", ".ini", ".json", ".yaml", ".yml", ".csv", ".html", ".css"}


def project_files(root: Path) -> list[Path]:
    out = []
    for p in sorted(root.rglob("*")):
        rel = p.relative_to(root)
        if p.is_file() and p.suffix.lower() in TEXT and not any(x in SKIP_DIRS or x.endswith(".egg-info") for x in rel.parts):
            out.append(p)
    return out


def code_lines(root: Path) -> int:
    """Non-blank lines of code (Python, JavaScript, TypeScript): the size the website charges by."""
    total = 0
    for p in project_files(root):
        if p.suffix in CODE:
            try:
                total += sum(1 for line in p.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip())
            except OSError:
                pass
    return total


def _score(rel: str, text: str, issue: str, words: set[str]) -> float:
    low, name = issue.lower(), rel.rsplit("/", 1)[-1].lower()
    score = 0.0
    if rel.lower() in low or name in low:
        score += 20
    stem = name.rsplit(".", 1)[0]
    if len(stem) > 3 and re.search(rf"\b{re.escape(stem)}\b", low):
        score += 8
    defined = set(re.findall(r"^\s*(?:def|class)\s+(\w+)", text, re.M))
    score += 5 * len(defined & words)
    score += 0.2 * sum(1 for w in words if w in text)
    if rel.endswith(tuple(CODE)):
        score += 2
    if "test" in name:
        score -= 1  # tests help, but the code under test matters more
    return score


def project_context(root: Path, issue: str, budget: int = 60_000) -> str:
    """A file map plus the full text of the files most likely to matter, within ``budget`` characters."""
    files = project_files(root)
    words = {w for w in re.findall(r"[A-Za-z_]\w{3,}", issue)}
    entries = []
    for p in files:
        rel = p.relative_to(root).as_posix()
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        entries.append((rel, text))
    ranked = sorted(entries, key=lambda e: (-_score(e[0], e[1], issue, words), len(e[1])))
    shown, used = [], 0
    for rel, text in ranked:
        if used + len(text) > budget:
            continue
        shown.append((rel, text))
        used += len(text)
    shown_names = {r for r, _ in shown}
    lines = ["<project_map>"]
    for rel, text in entries:
        lines.append(f"{rel}  ({len(text.splitlines())} lines){'' if rel in shown_names else '  [not shown: use read_file]'}")
    lines.append("</project_map>")
    for rel, text in sorted(shown):
        lines.append(f'<file path="{rel}">\n{text.rstrip()}\n</file>')
    return "\n".join(lines)


python_lines = code_lines  # older name, kept for callers
