"""LLM clients.

* ``OpenRouterClient`` talks to any model on OpenRouter (OpenAI-compatible
  chat-completions API with native tool calling). Pure standard library.
* ``ScriptedClient`` replays a fixed list of tool calls. It powers the offline
  test-suite and the ``--model mock`` demo, so the whole harness can be
  verified without an API key or an internet connection.
"""

from __future__ import annotations

import http.client
import json
import os
import random
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434/v1/chat/completions")
NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions"


_NETWORK_DOWN_MARKERS = ("getaddrinfo", "11001", "11004", "Name or service not known",
                         "Temporary failure in name resolution", "Network is unreachable", "10051", "10065")


def network_is_down(err: BaseException) -> bool:
    return any(m in str(err) for m in _NETWORK_DOWN_MARKERS)


# Created once at import: creating it lazily let two threads each make their own lock.
_NET_LOCK = threading.Lock()


def wait_for_network(host: str, max_wait: float = 6 * 3600, poll: float = 30.0) -> bool:
    """Block until `host` resolves again (Wi-Fi back, PC awake...). Returns False after max_wait.

    One lock makes parallel workers share a single wait instead of each printing their own.
    """
    import socket
    with _NET_LOCK:
        start = time.time()
        announced = False
        while time.time() - start < max_wait:
            try:
                socket.getaddrinfo(host, 443)
                if announced:
                    print(f"[network] Connection is back after {int(time.time() - start)}s; resuming.", flush=True)
                return True
            except OSError:
                if not announced:
                    print(f"[network] No internet connection: pausing until {host} is reachable again...", flush=True)
                    announced = True
                time.sleep(poll)
        return False


class RateLimiter:
    """Thread-safe 'at most N requests per minute' limiter shared by all agents of a provider."""

    def __init__(self, per_minute: float):
        import threading
        self.interval = 60.0 / per_minute
        self.next_slot = 0.0
        self.lock = threading.Lock()

    def wait(self) -> None:
        with self.lock:
            now = time.monotonic()
            slot = max(now, self.next_slot)
            self.next_slot = slot + self.interval
        if slot > now:
            time.sleep(slot - now)


# NVIDIA's free tier allows 40 requests/minute across all models: stay safely below it.
NVIDIA_LIMITER = RateLimiter(float(os.environ.get("NVIDIA_RPM", "25")))


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]
    raw_arguments: str = ""


@dataclass
class LLMResponse:
    content: str
    tool_calls: list[ToolCall]
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0
    raw_message: dict[str, Any] = field(default_factory=dict)


class LLMError(RuntimeError):
    pass


class QuotaExhausted(LLMError):
    """The account's daily/monthly quota or credits are used up: retrying cannot help."""


def _parse_tool_calls(message: dict[str, Any]) -> list[ToolCall]:
    calls = []
    for i, tc in enumerate(message.get("tool_calls") or []):
        fn = tc.get("function", {})
        raw = fn.get("arguments") or "{}"
        try:
            args = json.loads(raw) if isinstance(raw, str) else dict(raw)
            if not isinstance(args, dict):
                args = {"_invalid": raw}
        except json.JSONDecodeError:
            # Surface the problem to the agent instead of crashing: the loop
            # returns an error message and the model can try again.
            args = {"_invalid": raw}
        calls.append(ToolCall(id=tc.get("id") or f"call_{i}", name=fn.get("name", ""),
                              arguments=args, raw_arguments=raw if isinstance(raw, str) else json.dumps(raw)))
    return calls


class OpenRouterClient:
    """Minimal, dependency-free OpenRouter client with retries and cost tracking."""

    def __init__(self, model: str, api_key: str | None = None, temperature: float = 0.0,
                 max_tokens: int = 4096, timeout: float = 120.0, max_retries: int = 5, url: str | None = None,
                 limiter: RateLimiter | None = None):
        self.model = model
        self.url = url
        self.limiter = limiter
        self.api_key = api_key or os.environ.get("OPENROUTER_API_KEY")
        if not self.api_key:
            raise LLMError("OPENROUTER_API_KEY is not set. Get a key at https://openrouter.ai/keys "
                           "and put it in your environment or in a .env file.")
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.timeout = timeout
        self.max_retries = max_retries

    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        payload: dict[str, Any] = {
            "model": self.model,
            "stream": False,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "usage": {"include": True},  # OpenRouter returns the real $ cost
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        if self.url is not None:
            payload.pop("usage", None)  # OpenRouter-only field (other providers may reject it)
        body = json.dumps(payload).encode()
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "https://github.com/bugsmith-agent",
            "X-Title": "Bugsmith",
        }
        last_err: Exception | None = None
        attempt = 0
        network_waits = 0
        while attempt < self.max_retries:
            if self.limiter:
                self.limiter.wait()
            req = urllib.request.Request(self.url or OPENROUTER_URL, data=body, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    data = json.loads(resp.read().decode())
                if "error" in data:
                    raise LLMError(f"OpenRouter error: {data['error']}")
                choice = data["choices"][0]
                msg = choice["message"]
                usage = data.get("usage") or {}
                return LLMResponse(
                    content=msg.get("content") or "",
                    tool_calls=_parse_tool_calls(msg),
                    prompt_tokens=int(usage.get("prompt_tokens") or 0),
                    completion_tokens=int(usage.get("completion_tokens") or 0),
                    cost=float(usage.get("cost") or 0.0),
                    raw_message=msg,
                )
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors="replace")
                if e.code == 402 or (e.code == 429 and ("per-day" in detail or "daily" in detail)):
                    raise QuotaExhausted(_quota_message(e.code, detail)) from e
                last_err = LLMError(f"HTTP {e.code}: {_short_error(detail)}")
                if e.code not in (408, 429, 500, 502, 503, 504):
                    raise last_err from e
                if e.code == 429:
                    # rate limited: respect Retry-After, otherwise back off much longer than for other errors
                    try:
                        wait = float(e.headers.get("Retry-After") or 0)
                    except (TypeError, ValueError):
                        wait = 0.0
                    time.sleep(max(wait, min(300.0, 15.0 * 2 ** attempt)) + random.random() * 5)
                    attempt += 1
                    continue
            except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException,
                    OSError, KeyError, IndexError, json.JSONDecodeError) as e:
                # transient: dropped connections (RemoteDisconnected), resets, timeouts, bad bodies
                last_err = e
                if network_is_down(e):
                    # the whole machine is offline: wait for it instead of burning retries and tasks
                    host = urllib.parse.urlparse(self.url or OPENROUTER_URL).hostname or "openrouter.ai"
                    if self.url and self.url.startswith(("http://127.", "http://localhost")):
                        pass  # local Ollama: DNS is irrelevant
                    elif network_waits < 50 and wait_for_network(host):
                        network_waits += 1
                        continue  # an outage does not use up a retry attempt
            # exponential backoff with jitter (free models rate-limit often)
            time.sleep(min(60, 2 ** attempt + random.random()))
            attempt += 1
        raise LLMError(f"Request failed after {self.max_retries} attempts: {last_err}")


def key_status(api_key: str | None = None, timeout: float = 30.0) -> dict[str, Any]:
    """Account/key status from OpenRouter (GET /api/v1/key and /api/v1/credits). Costs no requests."""
    api_key = api_key or os.environ.get("OPENROUTER_API_KEY")
    if not api_key:
        raise LLMError("OPENROUTER_API_KEY is not set (put it in bugsmith.env or .env)")
    out: dict[str, Any] = {}
    for name, url in (("key", "https://openrouter.ai/api/v1/key"), ("credits", "https://openrouter.ai/api/v1/credits")):
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {api_key}"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                out[name] = json.loads(resp.read().decode()).get("data", {})
        except urllib.error.HTTPError as e:
            out[name] = {"error": f"HTTP {e.code}: {_short_error(e.read().decode(errors='replace'))}"}
        except (urllib.error.URLError, TimeoutError) as e:
            out[name] = {"error": f"network error: {e}"}
    return out


def _short_error(body: str) -> str:
    try:
        return str(json.loads(body)["error"]["message"])[:300]
    except (ValueError, KeyError, TypeError):
        return body[:300]


def _quota_message(code: int, body: str) -> str:
    msg = _short_error(body)
    reset = ""
    try:
        ms = int(json.loads(body)["error"]["metadata"]["headers"]["X-RateLimit-Reset"])
        reset = " Resets at " + time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000)) + " (your local time)."
    except (ValueError, KeyError, TypeError):
        pass
    return f"API quota exhausted (HTTP {code}): {msg}.{reset}"


class OllamaClient(OpenRouterClient):
    """A local model served by Ollama (OpenAI-compatible API): free, private, no quota.

    Use model ids like ``ollama/qwen2.5-coder:7b``. The model must support tool calling.
    """

    def __init__(self, model: str, **kwargs: Any):
        kwargs.setdefault("timeout", 900.0)  # CPUs can be slow
        kwargs.setdefault("max_retries", 2)
        super().__init__(model, api_key="ollama", url=OLLAMA_URL, **kwargs)
        self.model = model

    def chat(self, messages, tools):
        try:
            return super().chat(messages, tools)
        except LLMError as e:
            if "Connection refused" in str(e) or "actively refused" in str(e) or "10061" in str(e):
                raise LLMError("Ollama is not running. Start the Ollama app, then try again.") from e
            raise


class NvidiaClient(OpenRouterClient):
    """Free hosted models from NVIDIA's API catalog (build.nvidia.com), e.g.
    ``nim:qwen/qwen3-coder-480b-a35b-instruct``. Needs NVIDIA_API_KEY (starts with nvapi-)."""

    def __init__(self, model: str, **kwargs: Any):
        key = kwargs.pop("api_key", None) or os.environ.get("NVIDIA_API_KEY")
        if not key:
            raise LLMError("NVIDIA_API_KEY is not set. Create a key on build.nvidia.com and add "
                           "NVIDIA_API_KEY=nvapi-... to bugsmith.env")
        kwargs.setdefault("timeout", 300.0)
        kwargs.setdefault("max_retries", 10)  # shared 40 RPM limit: be patient on 429s (up to ~30 min)
        super().__init__(model, api_key=key, url=NVIDIA_URL, limiter=NVIDIA_LIMITER, **kwargs)


def make_llm(model: str, **kwargs: Any):
    """'nim:<id>' -> NVIDIA API catalog; 'ollama/<name>' -> local Ollama; anything else -> OpenRouter."""
    if model.startswith("nim:"):
        return NvidiaClient(model[len("nim:"):], **kwargs)
    if model.startswith("ollama/"):
        return OllamaClient(model[len("ollama/"):], **kwargs)
    return OpenRouterClient(model, **kwargs)


# Preferred NVIDIA models for agentic coding, best first (substring match, newest version wins).
NVIDIA_PREFERENCES = [
    "qwen3-coder-480b", "qwen3-coder", "kimi-k", "glm-5", "deepseek-v3", "nemotron-3-ultra",
    "mistral-large", "nemotron-3.5-super", "devstral", "gpt-oss-120b", "glm-4.7", "llama-3.3-70b",
]
_NOT_CHAT = ("embed", "safety", "guard", "starcoder", "reward", "rerank")


def pick_nvidia_models(available: list[str], n: int = 2) -> list[str]:
    """Choose the n best coding models (from different families) among the ids a key can use."""
    chosen: list[str] = []
    for pref in NVIDIA_PREFERENCES:
        family = pref.split("-")[0]
        if any(family in c for c in chosen):
            continue
        matches = sorted((m for m in available if pref in m.lower()
                          and not any(x in m.lower() for x in _NOT_CHAT)), reverse=True)
        if matches:
            chosen.append(matches[0])
        if len(chosen) >= n:
            break
    return chosen


def nvidia_ranked(available: list[str]) -> list[str]:
    """All usable chat models, best first (one list, families may repeat)."""
    ranked: list[str] = []
    for pref in NVIDIA_PREFERENCES:
        for m in sorted(available, reverse=True):
            if pref in m.lower() and m not in ranked and not any(x in m.lower() for x in _NOT_CHAT):
                ranked.append(m)
    return ranked


def tool_call_works(model: str, timeout: float = 45.0) -> tuple[bool, str]:
    """Send one tiny tool-calling request. Returns (ok, detail)."""
    tool = [{"type": "function", "function": {"name": "finish", "description": "Say you are done.",
             "parameters": {"type": "object", "properties": {"summary": {"type": "string"}},
                            "required": ["summary"]}}}]
    t0 = time.time()
    try:
        r = make_llm(model, max_retries=1, max_tokens=300, timeout=timeout).chat(
            [{"role": "user", "content": "Call the finish tool with summary 'pong'."}], tool)
    except Exception as e:
        return False, f"{type(e).__name__}: {str(e)[:120]}"
    ok = any(c.name == "finish" for c in r.tool_calls)
    return ok, f"{'tool call OK' if ok else 'answered without calling the tool'} in {time.time() - t0:.1f}s"


def nvidia_models(api_key: str | None = None) -> list[str]:
    """Model ids available to this NVIDIA key (GET /v1/models)."""
    key = api_key or os.environ.get("NVIDIA_API_KEY")
    if not key:
        raise LLMError("NVIDIA_API_KEY is not set")
    req = urllib.request.Request("https://integrate.api.nvidia.com/v1/models",
                                 headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode())
    return sorted(m["id"] for m in data.get("data", []))


class ScriptedClient:
    """Replays a scripted conversation. Each step is ``(tool_name, arguments)``."""

    def __init__(self, script: list[tuple[str, dict[str, Any]]]):
        self.script = list(script)
        self.model = "mock/scripted"
        self.calls = 0

    def chat(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        if not tools:  # plain text request (e.g. reflection): don't consume the script
            return LLMResponse(content="- (scripted lessons) re-check every requirement.", tool_calls=[],
                               prompt_tokens=50, completion_tokens=10)
        # Test-only: BUGSMITH_MOCK_DELAY seconds per step, to try the website's live view on a slow run
        time.sleep(float(os.environ.get("BUGSMITH_MOCK_DELAY", "0") or 0))
        if self.calls >= len(self.script):
            name, args = "finish", {"summary": "Script exhausted."}
        else:
            name, args = self.script[self.calls]
        self.calls += 1
        call = ToolCall(id=f"call_{self.calls}", name=name, arguments=args, raw_arguments=json.dumps(args))
        return LLMResponse(content="", tool_calls=[call], prompt_tokens=100, completion_tokens=20,
                           raw_message={"role": "assistant", "content": "", "tool_calls": [{
                               "id": call.id, "type": "function",
                               "function": {"name": name, "arguments": json.dumps(args)}}]})


KEY_PREFIXES = {"nvapi-": "NVIDIA_API_KEY", "sk-or-": "OPENROUTER_API_KEY"}


def load_dotenv(path: str = ".env") -> None:
    """Tiny, forgiving .env loader (no python-dotenv needed).

    Handles a UTF-8 BOM, `export X=...`, quotes, spaces around '=', and a key pasted on its own
    line or after a comment (recognised by its prefix: nvapi- or sk-or-). Never overrides a
    non-empty value already set in the environment.
    """
    if not os.path.exists(path):
        return
    import re
    data = open(path, "rb").read()
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = data.decode("utf-16", errors="replace")  # Notepad "Unicode" encoding
    else:
        text = data.decode("utf-8-sig", errors="replace")
    for raw in text.splitlines():
        line = raw.strip().lstrip("\ufeff")
        if not line:
            continue
        found_raw_key = False
        for prefix, var in KEY_PREFIXES.items():
            for token in re.findall(re.escape(prefix) + r"[A-Za-z0-9_\-]{10,}", line):
                if not os.environ.get(var):
                    os.environ[var] = token
                found_raw_key = True
        if found_raw_key or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export "):].strip()
        value = value.strip().strip('"').strip("'")
        if key and not os.environ.get(key):
            os.environ[key] = value


def describe_env_file(path: str, var: str, prefix: str) -> str:
    """Safe diagnostic for a key file: never prints the key itself."""
    if not os.path.exists(path):
        return f"{path}: file not found in {os.getcwd()}"
    data = open(path, "rb").read()
    text = data.decode("utf-8-sig", errors="replace")
    enc = "UTF-16 (re-save as UTF-8!)" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "UTF-8"
    has_prefix = prefix in text or prefix in data.decode("utf-16", errors="ignore")
    lines = [line for line in text.splitlines() if var in line]
    return (f"{path}: {len(data)} bytes, encoding {enc}, lines mentioning {var}: {len(lines)}, "
            f"contains a key starting with '{prefix}': {'yes' if has_prefix else 'NO'}")
