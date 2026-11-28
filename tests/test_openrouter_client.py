"""Tests the real OpenRouter client against a local fake server (no internet, no key needed)."""

import json
import os
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

from bugsmith import llm


class FakeOpenRouter(BaseHTTPRequestHandler):
    requests: list = []
    fail_first = 0
    daily_quota_gone = False
    drop_first = 0

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FakeOpenRouter.requests.append({"body": body, "auth": self.headers.get("Authorization")})
        if FakeOpenRouter.drop_first > 0:  # hang up without any response (RemoteDisconnected)
            FakeOpenRouter.drop_first -= 1
            self.close_connection = True
            return
        if FakeOpenRouter.daily_quota_gone:
            body = json.dumps({"error": {"message": "Rate limit exceeded: free-models-per-day", "code": 429,
                                         "metadata": {"headers": {"X-RateLimit-Reset": "1795737600000"}}}}).encode()
            self.send_response(429)
            self.end_headers()
            self.wfile.write(body)
            return
        if FakeOpenRouter.fail_first > 0:
            FakeOpenRouter.fail_first -= 1
            self.send_response(429)
            self.end_headers()
            self.wfile.write(b'{"error": "rate limited"}')
            return
        reply = {"choices": [{"message": {"role": "assistant", "content": "Let me look.", "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "list_files", "arguments": "{}"}}]}}],
                 "usage": {"prompt_tokens": 50, "completion_tokens": 7, "cost": 0.00012}}
        data = json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


# clearing the environment must not drop NO_PROXY, or a proxy would intercept the fake local server
KEEP_PROXY_BYPASS = {k: v for k, v in os.environ.items() if k.lower() == "no_proxy"}


class TestOpenRouterClient(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), FakeOpenRouter)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/api/v1/chat/completions"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        FakeOpenRouter.requests = []
        FakeOpenRouter.fail_first = 0
        FakeOpenRouter.daily_quota_gone = False
        FakeOpenRouter.drop_first = 0
        self.env = mock.patch.dict(os.environ, {"NO_PROXY": "*", "no_proxy": "*"})
        self.env.start()
        self.url_patch = mock.patch.object(llm, "OPENROUTER_URL", self.url)
        self.url_patch.start()
        self.sleep = mock.patch.object(llm.time, "sleep", lambda s: None)
        self.sleep.start()

    def tearDown(self):
        mock.patch.stopall()

    def test_request_and_response(self):
        client = llm.OpenRouterClient("some/model", api_key="sk-test")
        resp = client.chat([{"role": "user", "content": "hi"}], [{"type": "function", "function": {"name": "x"}}])
        self.assertEqual(resp.tool_calls[0].name, "list_files")
        self.assertEqual((resp.prompt_tokens, resp.completion_tokens), (50, 7))
        self.assertAlmostEqual(resp.cost, 0.00012)
        sent = FakeOpenRouter.requests[0]
        self.assertEqual(sent["auth"], "Bearer sk-test")
        self.assertEqual(sent["body"]["model"], "some/model")
        self.assertEqual(sent["body"]["usage"], {"include": True})

    def test_retries_on_rate_limit(self):
        FakeOpenRouter.fail_first = 2
        client = llm.OpenRouterClient("m", api_key="k")
        resp = client.chat([], [])
        self.assertEqual(len(FakeOpenRouter.requests), 3)
        self.assertEqual(resp.tool_calls[0].name, "list_files")

    def test_daily_quota_is_not_retried(self):
        FakeOpenRouter.daily_quota_gone = True
        client = llm.OpenRouterClient("m", api_key="k")
        with self.assertRaises(llm.QuotaExhausted) as ctx:
            client.chat([], [])
        self.assertEqual(len(FakeOpenRouter.requests), 1)  # no pointless retries
        self.assertIn("free-models-per-day", str(ctx.exception))
        self.assertIn("Resets at", str(ctx.exception))

    def test_benchmark_stops_on_quota(self):
        import tempfile
        from pathlib import Path
        from bugsmith.evaluate import RunSpec, load_tasks, run_benchmark
        from bugsmith.strategies import SolveConfig
        FakeOpenRouter.daily_quota_gone = True
        tasks = load_tasks(["lru_cache_recency", "token_bucket", "eventbus_once"])
        with tempfile.TemporaryDirectory() as tmp, mock.patch("bugsmith.evaluate.say"), \
                mock.patch.dict(os.environ, {"OPENROUTER_API_KEY": "k"}):
            rows = run_benchmark([RunSpec("some/model")], tasks, Path(tmp), SolveConfig(verbose=False))
            self.assertEqual(rows, [])  # nothing recorded, so --resume will redo everything
            self.assertEqual(len(FakeOpenRouter.requests), 1)  # stopped after the first refusal

    def test_ollama_local_model(self):
        with mock.patch.object(llm, "OLLAMA_URL", self.url), mock.patch.dict(os.environ, KEEP_PROXY_BYPASS, clear=True):
            client = llm.make_llm("ollama/qwen2.5-coder:7b")  # no API key needed
            self.assertIsInstance(client, llm.OllamaClient)
            resp = client.chat([{"role": "user", "content": "hi"}], [])
        self.assertEqual(resp.tool_calls[0].name, "list_files")
        self.assertEqual(FakeOpenRouter.requests[0]["body"]["model"], "qwen2.5-coder:7b")

    def test_ollama_not_running(self):
        with mock.patch.object(llm, "OLLAMA_URL", "http://127.0.0.1:9/v1/chat/completions"):
            client = llm.make_llm("ollama/x", max_retries=1)
            with self.assertRaises(llm.LLMError) as ctx:
                client.chat([], [])
        self.assertIn("Ollama", str(ctx.exception))

    def test_nvidia_provider(self):
        with mock.patch.object(llm, "NVIDIA_URL", self.url), mock.patch.dict(os.environ, {"NVIDIA_API_KEY": "nvapi-test"}):
            client = llm.make_llm("nim:qwen/qwen3-coder-480b-a35b-instruct")
            self.assertIsInstance(client, llm.NvidiaClient)
            resp = client.chat([{"role": "user", "content": "hi"}], [{"type": "function", "function": {"name": "x"}}])
        sent = FakeOpenRouter.requests[0]
        self.assertEqual(sent["auth"], "Bearer nvapi-test")
        self.assertEqual(sent["body"]["model"], "qwen/qwen3-coder-480b-a35b-instruct")
        self.assertNotIn("usage", sent["body"])  # OpenRouter-only field is not sent
        self.assertEqual(resp.tool_calls[0].name, "list_files")

    def test_nvidia_missing_key(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(llm.LLMError) as ctx:
                llm.make_llm("nim:some/model")
        self.assertIn("NVIDIA_API_KEY", str(ctx.exception))

    def test_rate_limiter_spaces_requests(self):
        import time as _t
        self.sleep.stop()  # use the real sleep here
        lim = llm.RateLimiter(per_minute=600)  # one every 0.1 s
        t0 = _t.monotonic()
        for _ in range(4):
            lim.wait()
        self.assertGreaterEqual(_t.monotonic() - t0, 0.29)
        self.sleep.start()

    def test_retries_when_server_hangs_up(self):
        FakeOpenRouter.drop_first = 2
        resp = llm.OpenRouterClient("m", api_key="k").chat([], [])
        self.assertEqual(resp.tool_calls[0].name, "list_files")
        self.assertEqual(len(FakeOpenRouter.requests), 3)

    def test_waits_for_internet_instead_of_failing(self):
        real_urlopen = urllib.request.urlopen
        state = {"n": 0}

        def flaky_urlopen(req, timeout=None):
            state["n"] += 1
            if state["n"] <= 3:  # Wi-Fi down: DNS fails
                raise urllib.error.URLError(OSError(11001, "getaddrinfo failed"))
            return real_urlopen(req, timeout=timeout)
        with mock.patch.object(llm.urllib.request, "urlopen", flaky_urlopen), \
                mock.patch.object(llm, "wait_for_network", return_value=True) as waited:
            resp = llm.OpenRouterClient("m", api_key="k", max_retries=2).chat([], [])
        self.assertEqual(resp.tool_calls[0].name, "list_files")
        self.assertEqual(waited.call_count, 3)  # paused 3 times, did not give up after 2 attempts

    def test_missing_key(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(llm.LLMError):
                llm.OpenRouterClient("m", api_key=None)


if __name__ == "__main__":
    unittest.main()
