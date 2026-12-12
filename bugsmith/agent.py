"""The agent loop: think -> call a tool -> observe -> repeat.

One ``Agent`` class powers every role (solo engineer, planner, coder, reviewer). A role is just
a system prompt, a set of workspace tools it may use, and the *terminal* tools that end its turn
(``finish``, ``submit_plan``, ``submit_review``...).
"""

from __future__ import annotations

import json
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol
from collections.abc import Callable

from .llm import LLMResponse
from .tools import EDIT_TOOLS, SCHEMAS_BY_NAME, Workspace, _tool

EventFn = Callable[[dict[str, Any]], None]

SYSTEM_PROMPT = """You are Bugsmith, an autonomous software engineer. You are given a bug report \
(an "issue") and a Python repository. Your job is to fix the bug in the source code.

Work like a senior engineer:
1. EXPLORE: list the files and read the code that the issue touches. The bug is not always \
in the file the issue mentions - follow the call chain.
2. REPRODUCE: use run_python to write a tiny script that shows the wrong behaviour.
3. ROOT CAUSE: find the real cause, not the symptom. Think about every case the issue \
describes, including edge cases (empty input, boundaries, ordering, rounding).
4. FIX: make a minimal, clean change with replace_in_file. Do not edit tests. Do not \
special-case the example values from the issue - the fix must work in general.
5. VERIFY: re-run your reproduction and run_tests. Hidden tests will also check the \
behaviour described in the issue, so make sure every requirement in it holds.
6. Call finish with a one-paragraph summary of the root cause and the fix.

Use one tool at a time and read tool output carefully. Be efficient."""

FAST_PROMPT = """You are Bugsmith, an AI software engineer working for a user on their own project \
(Python, JavaScript or TypeScript). The user asks you to fix a bug, change how the code behaves, or \
write new code.

The project map and the relevant files are already included in the request, complete and up to \
date, so do not list or read them again (use read_file only for files marked "not shown").

Work quickly and carefully:
1. Find the cause (or where the new code belongs) in the code shown.
2. Change the code directly: replace_in_file with the exact current text, or write_file for a new \
or fully rewritten file. Keep the user's style and keep the change focused. Do not edit tests \
unless the user asks.
3. If the project has tests, call run_tests once after your change. If it has none, you may check \
a tricky case with run_python (Python) or run_node (JavaScript).
4. Call finish with a short summary for the user: what was wrong and what you changed, in two to \
four plain sentences, in the same language as the user's request.

You may call several tools in one reply. Most requests need two to five tool calls."""

FINISH_SCHEMA = SCHEMAS_BY_NAME["finish"]
MAX_FINISH_REFUSALS = 2


def _js_syntax_error(path: Path) -> str | None:
    """``node --check`` parses a JavaScript file without running it. None when it parses, or without Node."""
    node = shutil.which("node")
    if not node:
        return None
    try:
        proc = subprocess.run([node, "--check", str(path)], capture_output=True, text=True, timeout=15,
                              encoding="utf-8", errors="replace")
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode == 0:
        return None
    lines = [line for line in proc.stderr.splitlines() if line.strip() and not line.startswith("    at ")]
    return " ".join(lines[:4])[:400] or "syntax error"


def syntax_errors(workspace: Workspace, files: set[str]) -> list[str]:
    """Edited files that no longer parse: Python (compiled, never run) and plain JavaScript (node --check)."""
    problems = []
    for rel in sorted(files):
        if rel.endswith((".js", ".mjs", ".cjs")) and (workspace.root / rel).is_file():
            err = _js_syntax_error(workspace.root / rel)
            if err:
                problems.append(f"{rel}: {err}")
            continue
        if not rel.endswith(".py"):
            continue
        path = workspace.root / rel
        if not path.is_file():
            continue
        try:
            compile(path.read_text(encoding="utf-8", errors="replace"), rel, "exec")
        except SyntaxError as e:
            problems.append(f"{rel}, line {e.lineno}: {e.msg}" + (f"\n    {e.text.rstrip()}" if e.text else ""))
    return problems


class ChatClient(Protocol):
    model: str

    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse: ...


@dataclass
class AgentResult:
    finished: bool
    steps: int
    summary: str
    files_changed: list[str]
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0
    seconds: float = 0.0
    error: str = ""
    final_tool: str = ""
    final_args: dict[str, Any] = field(default_factory=dict)
    trajectory: list[dict[str, Any]] = field(default_factory=list)


def compact_history(messages: list[dict[str, Any]], keep_last: int = 6, max_chars: int = 400) -> None:
    """Context management: shorten old tool outputs so long sessions fit cheap models.

    The most recent ``keep_last`` tool results stay intact; older ones are cut down,
    which keeps the prompt small (and cheap) without losing the agent's own reasoning.
    """
    tool_idx = [i for i, m in enumerate(messages) if m.get("role") == "tool"]
    for i in tool_idx[:-keep_last] if keep_last else tool_idx:
        content = messages[i]["content"]
        if len(content) > max_chars and not content.startswith("[compacted]"):
            messages[i]["content"] = f"[compacted] {content[:max_chars]} ..."


class Agent:
    def __init__(self, client: ChatClient, max_steps: int = 30, verbose: bool = True,
                 max_cost: float | None = None, system_prompt: str = SYSTEM_PROMPT,
                 tools: list[str] | None = None, terminal_tools: list[dict[str, Any]] | None = None,
                 role: str = "solo", on_event: EventFn | None = None, log_prefix: str = ""):
        self.client = client
        self.max_steps = max_steps
        self.verbose = verbose
        self.max_cost = max_cost
        self.system_prompt = system_prompt
        self.tool_names = list(tools if tools is not None else EDIT_TOOLS)
        self.terminal = {t["function"]["name"]: t for t in (terminal_tools or [FINISH_SCHEMA])}
        self.role = role
        self.on_event = on_event
        self.log_prefix = log_prefix

    @property
    def schemas(self) -> list[dict[str, Any]]:
        return [SCHEMAS_BY_NAME[n] for n in self.tool_names] + list(self.terminal.values())

    def _log(self, msg: str) -> None:
        if self.verbose:
            print(f"{self.log_prefix}{msg}", flush=True)

    def _emit(self, event: dict[str, Any]) -> None:
        if self.on_event:
            try:
                self.on_event({"role": self.role, **event})
            except Exception:
                pass

    def run(self, workspace: Workspace, task: str) -> AgentResult:
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": self.system_prompt},
            {"role": "user", "content": task},
        ]
        result = AgentResult(finished=False, steps=0, summary="", files_changed=[])
        changed_before = set(workspace.files_changed)
        t0 = time.time()
        nudges = 0
        refusals = 0  # times finish was refused because an edited file does not parse
        terminal_names = ", ".join(f"`{n}`" for n in self.terminal)

        for step in range(1, self.max_steps + 1):
            result.steps = step
            compact_history(messages)
            try:
                resp = self.client.chat(messages, self.schemas)
            except Exception as e:
                result.error = f"LLM error: {type(e).__name__}: {e}"
                self._log(f"  !! {result.error}")
                self._emit({"type": "error", "message": result.error})
                break
            result.prompt_tokens += resp.prompt_tokens
            result.completion_tokens += resp.completion_tokens
            result.cost += resp.cost

            if resp.content.strip():
                self._log(f"  [{self.role} {step}] thought: {resp.content.strip()[:200]}")

            if not resp.tool_calls:
                # Some models answer in prose; push them back to tool use.
                messages.append({"role": "assistant", "content": resp.content or ""})
                result.trajectory.append({"role": self.role, "step": step, "thought": resp.content, "tool": None})
                self._emit({"type": "thought", "step": step, "thought": resp.content})
                nudges += 1
                if nudges > 3:
                    result.error = "model stopped calling tools"
                    break
                messages.append({"role": "user", "content": "Please continue by calling a tool. "
                                 f"When you are done, call {terminal_names}."})
                continue

            assistant: dict[str, Any] = {
                "role": "assistant", "content": resp.content or None,
                "tool_calls": [{"id": c.id, "type": "function",
                                "function": {"name": c.name, "arguments": c.raw_arguments or
                                             json.dumps(c.arguments)}} for c in resp.tool_calls]}
            # Reasoning models on OpenRouter need their reasoning blocks passed back with tool calls.
            if resp.raw_message.get("reasoning_details"):
                assistant["reasoning_details"] = resp.raw_message["reasoning_details"]
            messages.append(assistant)

            done = False
            for call in resp.tool_calls:
                broken = (syntax_errors(workspace, workspace.files_changed - changed_before)
                          if call.name == "finish" and refusals < MAX_FINISH_REFUSALS else [])
                if call.name in self.terminal and "_invalid" not in call.arguments and broken:
                    # Never hand the user code that does not even parse: send the agent back to fix it.
                    refusals += 1
                    output = ("NOT FINISHED: these files you edited do not parse any more:\n"
                              + "\n".join(broken) + "\nFix them, then call finish again.")
                elif call.name in self.terminal and "_invalid" not in call.arguments:
                    output = "Done."
                    result.final_tool, result.final_args = call.name, dict(call.arguments)
                    done = True
                elif call.name in self.tool_names:
                    output = workspace.dispatch(call.name, call.arguments)
                else:
                    allowed = ", ".join(self.tool_names + list(self.terminal))
                    output = (f"ERROR: tool '{call.name}' is not available to the {self.role}. "
                              f"Available: {allowed}")
                    if "_invalid" in call.arguments:
                        output = f"ERROR: your arguments were not valid JSON: {call.arguments['_invalid'][:300]}"
                first = output.splitlines()[0][:100] if output else ""
                self._log(f"  [{self.role} {step}] {call.name}({json.dumps(call.arguments)[:120]}) -> {first}")
                messages.append({"role": "tool", "tool_call_id": call.id, "content": output})
                entry = {"role": self.role, "step": step, "thought": resp.content, "tool": call.name,
                         "args": call.arguments, "output": output[:3000]}
                result.trajectory.append(entry)
                self._emit({"type": "tool", **entry, "output": output[:1500]})
                if done:
                    break

            if done:
                result.finished = True
                result.summary = str(result.final_args.get("summary") or result.final_args.get("feedback")
                                     or result.final_args.get("plan") or "")
                break
            if self.max_cost is not None and result.cost > self.max_cost:
                result.error = f"cost budget ${self.max_cost} exceeded"
                break
            if step == self.max_steps - 2:
                messages.append({"role": "user", "content": "You are almost out of steps. Wrap up now "
                                 f"and call {terminal_names}."})

        result.files_changed = sorted(workspace.files_changed - changed_before)
        result.seconds = round(time.time() - t0, 1)
        return result


# ------------------------------------------------------------------ team roles
PLANNER_PROMPT = """You are the PLANNER in a team of AI engineers fixing a bug. You can read and run \
code but you cannot edit files. Investigate the repository, reproduce the bug with run_python, and \
locate the root cause(s). The issue may hide several separate bugs, sometimes in a different module \
than the symptom. Then call submit_plan with:
- a numbered list of every requirement stated in the issue (these are what hidden tests check);
- the root cause of each failure, with file names and line numbers;
- the exact changes the coder should make.
Be concrete and complete; the coder relies only on your plan."""

CODER_PROMPT = SYSTEM_PROMPT + """

You are the CODER in a team. A planner has already investigated; their plan is included below. \
Verify it quickly, implement it, and test every requirement. If a reviewer sends feedback, \
address every point."""

REVIEWER_PROMPT = """You are the REVIEWER in a team of AI engineers. A coder has changed the code to \
fix the issue below; the diff is included. You cannot edit files, but you can read code, run tests \
and run Python. Be strict and adversarial:
1. Extract every requirement from the issue, including edge cases (empty input, negatives, \
boundaries, ordering, mutation of inputs, error cases).
2. For EACH requirement write and run a quick check with run_python. Do not trust the coder's summary.
3. Check the fix is general (no special-casing of example values) and the existing tests pass.
Then call submit_review with verdict "approve" only if every requirement holds; otherwise \
"request_changes" with precise, actionable feedback listing each failing requirement and evidence."""

SUBMIT_PLAN = _tool("submit_plan", "Hand the plan to the coder.",
                    {"plan": {"type": "string", "description": "Requirements, root causes, and changes"}},
                    ["plan"])
SUBMIT_REVIEW = _tool("submit_review", "Give your verdict on the coder's fix.",
                      {"verdict": {"type": "string", "enum": ["approve", "request_changes"]},
                       "feedback": {"type": "string"}}, ["verdict", "feedback"])

REFLECT_PROMPT = """You are a senior engineer coaching a junior AI agent that just FAILED to fully fix \
a bug. Read the issue and the condensed log of the failed attempt. In at most 8 bullet points, say \
what went wrong and what the next attempt must do differently (requirements it missed, wrong \
assumptions, files it should look at). Be specific. Do not write code."""
