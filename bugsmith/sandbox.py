"""Where the agent's commands run: in a locked-down container, or directly on this machine.

When Bugsmith fixes code people upload, running their tests means running a stranger's code.
On a public server that code must not reach the network, the server's files or its other users.
With Docker available, every test run and every ``run_python`` happens in a throwaway container:

- no network at all, and no Linux capabilities;
- an unprivileged user, a read-only file system, the project mounted read-only;
- limits on memory, CPU, number of processes and time; the container is removed afterwards.

``BUGSMITH_SANDBOX`` chooses the mode:

- ``local`` (default): run on this machine, with CPU and memory limits on Linux and macOS. Right for
  your own PC, the benchmark, and projects that need packages installed on this machine;
- ``docker``: always Docker, and refuse to run anything if Docker is not available. Use this on any
  server that accepts code from other people;
- ``auto``: Docker when it answers, otherwise local.

``BUGSMITH_SANDBOX_IMAGE`` picks the image (default ``python:3.12-slim``); build your own on top of it
to offer common packages such as numpy or requests to the projects you fix.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import uuid
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

IMAGE = os.environ.get("BUGSMITH_SANDBOX_IMAGE", "python:3.12-slim")
NODE_IMAGE = os.environ.get("BUGSMITH_SANDBOX_NODE_IMAGE", "node:22-slim")


@dataclass
class Ran:
    returncode: int
    output: str
    timed_out: bool = False


class SandboxUnavailable(RuntimeError):
    pass


@lru_cache(maxsize=1)
def _docker_answers() -> bool:
    if not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "info", "--format", "{{.ServerVersion}}"], capture_output=True,
                              text=True, timeout=8).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def mode() -> str:
    """'docker' or 'local', following BUGSMITH_SANDBOX. Raises when Docker is required but missing."""
    wanted = os.environ.get("BUGSMITH_SANDBOX", "local").strip().lower()
    if wanted == "local":
        return "local"
    if _docker_answers():
        return "docker"
    if wanted == "docker":
        raise SandboxUnavailable("BUGSMITH_SANDBOX=docker but Docker is not available")
    return "local"


def container_user() -> str:
    """Run as the (non-root) user who owns the project files, so the code can read them; as
    "nobody" when this process is root or on Windows."""
    getuid = getattr(os, "getuid", None)
    if getuid is None or getuid() == 0:
        return "65534:65534"
    return f"{getuid()}:{os.getgid()}"


def docker_command(root: Path, argv: list[str], name: str, memory: str = "512m", image: str | None = None) -> list[str]:
    """The ``docker run`` line for one command. Kept separate so tests can check every limit."""
    return [
        "docker", "run", "--rm", "--name", name,
        "--network", "none",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--user", container_user(),
        "--read-only", "--tmpfs", "/tmp:rw,size=64m,mode=1777",
        "--memory", memory, "--memory-swap", memory, "--cpus", "1", "--pids-limit", "128",
        "-e", "PYTHONDONTWRITEBYTECODE=1", "-e", "HOME=/tmp",
        "-v", f"{root.resolve()}:/work:ro", "-w", "/work",
        image or IMAGE, *argv,
    ]


def _limit_resources() -> None:  # pragma: no cover - only runs in the child
    """POSIX only: cap memory and CPU of local runs so a bad patch can't hang the machine."""
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
        mem = 1024 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (mem, mem))
    except Exception:
        pass


def _limit_cpu() -> None:  # pragma: no cover - only runs in the child
    """For Node: V8 reserves a lot of virtual memory at start, so an address-space cap would stop it
    before it runs anything. Its heap is capped with --max-old-space-size instead."""
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (60, 60))
    except Exception:
        pass


# The only environment variables the user's code may see. Everything else (API keys, database
# passwords, tokens) stays out of reach, even when the code runs on this machine.
SAFE_ENV = ("PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ")


def safe_env() -> dict[str, str]:
    env = {k: os.environ[k] for k in SAFE_ENV if k in os.environ}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def run(root: Path, python_args: list[str], timeout: int) -> Ran:
    """Run ``python <python_args>`` with ``root`` as the working directory, sandboxed when possible."""
    return run_program(root, "python", python_args, timeout)


def node_available() -> bool:
    """Node.js can run the project's JavaScript tests: in the sandbox image, or installed here."""
    try:
        return mode() == "docker" or shutil.which("node") is not None
    except SandboxUnavailable:
        return False


def run_program(root: Path, program: str, args: list[str], timeout: int) -> Ran:
    """Run ``python`` or ``node`` with ``args`` in ``root``, in a container when the sandbox is on."""
    try:
        where = mode()
    except SandboxUnavailable as e:
        return Ran(1, f"SANDBOX UNAVAILABLE: {e}. Nothing was run.")
    if program == "node":
        args = ["--max-old-space-size=512", *args]  # Node's own memory cap (see _limit_cpu)
    if where == "docker":
        name = f"bugsmith-{uuid.uuid4().hex[:12]}"
        cmd = docker_command(root, [program, *args], name, image=NODE_IMAGE if program == "node" else IMAGE)
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 15)
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=30)
            return Ran(1, "", timed_out=True)
        out = (proc.stdout + proc.stderr).strip()
        if proc.returncode == 137:
            out += "\n(stopped: the code used more than its memory limit)"
        return Ran(proc.returncode, out)

    exe = sys.executable if program == "python" else shutil.which(program)
    if not exe:
        return Ran(1, f"{program} is not installed on this server.")
    kwargs: dict[str, Any] = {"cwd": root, "env": safe_env(), "capture_output": True, "text": True,
                              "encoding": "utf-8", "errors": "replace", "timeout": timeout}
    if os.name == "posix":
        kwargs["preexec_fn"] = _limit_cpu if program == "node" else _limit_resources
    try:
        proc = subprocess.run([exe, *args], **kwargs)
    except subprocess.TimeoutExpired:
        return Ran(1, "", timed_out=True)
    return Ran(proc.returncode, (proc.stdout + proc.stderr).strip())
