import os
import stat
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

from bugsmith import sandbox
from bugsmith.tools import Workspace, run_unittest

FAKE_DOCKER = textwrap.dedent('''\
    #!{python}
    """Stands in for docker: logs the arguments, then runs the python command on this machine."""
    import json, os, subprocess, sys
    args = sys.argv[1:]
    with open(os.environ["FAKE_DOCKER_LOG"], "a") as f:
        f.write(json.dumps(args) + "\\n")
    if args[:1] == ["info"]:
        print("99.0"); sys.exit(0)
    if args[:1] == ["run"]:
        image = args.index(os.environ["IMAGE"])
        mount = args[args.index("-v") + 1].rsplit(":", 2)[0]
        cmd = [sys.executable] + args[image + 2:]
        sys.exit(subprocess.run(cmd, cwd=mount).returncode)
    sys.exit(0)
''')


def project(files: dict[str, str]) -> Path:
    root = Path(tempfile.mkdtemp())
    for rel, text in files.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text, encoding="utf-8")
    return root


class SandboxCommandTest(unittest.TestCase):
    def test_never_root_in_the_container(self):
        self.assertNotEqual(sandbox.container_user().split(":")[0], "0")
        with mock.patch.object(os, "getuid", return_value=0, create=True):
            self.assertEqual(sandbox.container_user(), "65534:65534")

    def test_every_limit_is_on_the_docker_line(self):
        cmd = sandbox.docker_command(Path("/tmp/p"), ["python", "-c", "1"], "bugsmith-x")
        line = " ".join(cmd)
        for flag in ["--rm", "--network none", "--cap-drop ALL", "--security-opt no-new-privileges",
                     f"--user {sandbox.container_user()}", "--read-only", "--memory 512m", "--memory-swap 512m",
                     "--cpus 1", "--pids-limit 128", ":/work:ro"]:
            self.assertIn(flag, line)
        self.assertEqual(cmd[-3:], ["python", "-c", "1"])

    def test_local_mode_never_uses_docker(self):
        with mock.patch.dict(os.environ, {"BUGSMITH_SANDBOX": "local"}):
            self.assertEqual(sandbox.mode(), "local")

    def test_secrets_are_not_visible_to_the_users_code(self):
        secrets = {"NVIDIA_API_KEY": "nvapi-secret", "DB_PASSWORD": "pw", "BUGSMITH_INTERNAL_TOKEN": "t", "BUGSMITH_SANDBOX": "local"}
        with mock.patch.dict(os.environ, secrets):
            out = Workspace(project({"a.py": ""})).run_python(
                "import os; print(sorted(k for k in os.environ if 'KEY' in k or 'PASSWORD' in k or 'TOKEN' in k))")
        self.assertIn("exit code 0\n[]", out)

    def test_required_docker_missing_runs_nothing(self):
        sandbox._docker_answers.cache_clear()
        try:
            with mock.patch.dict(os.environ, {"BUGSMITH_SANDBOX": "docker", "PATH": ""}):
                ran = sandbox.run(project({"a.py": ""}), ["-c", "open('/tmp/ran','w')"], 10)
            self.assertIn("SANDBOX UNAVAILABLE", ran.output)
            self.assertNotEqual(ran.returncode, 0)
        finally:
            sandbox._docker_answers.cache_clear()


@unittest.skipIf(os.name != "posix", "the fake docker is a POSIX script")
class SandboxRoutingTest(unittest.TestCase):
    """Tests and run_python go through docker when it answers."""

    def setUp(self):
        self.bin = Path(tempfile.mkdtemp())
        fake = self.bin / "docker"
        fake.write_text(FAKE_DOCKER.format(python=sys.executable))
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.log = self.bin / "log.jsonl"
        self.env = mock.patch.dict(os.environ, {"PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
                                                "FAKE_DOCKER_LOG": str(self.log), "IMAGE": sandbox.IMAGE,
                                                "BUGSMITH_SANDBOX": "auto"})
        self.env.start()
        sandbox._docker_answers.cache_clear()

    def tearDown(self):
        self.env.stop()
        sandbox._docker_answers.cache_clear()

    def test_tests_and_snippets_run_in_the_container(self):
        root = project({"calc.py": "def add(a, b):\n    return a + b\n",
                        "tests/test_calc.py": "import unittest\nfrom calc import add\n"
                                              "class T(unittest.TestCase):\n    def test(self):\n        self.assertEqual(add(1, 2), 3)\n"})
        passed, out = run_unittest(root, "tests", 30)
        self.assertTrue(passed, out)
        self.assertIn("exit code 0\n5", Workspace(root).run_python("print(2 + 3)"))
        runs = [line for line in self.log.read_text().splitlines() if line.startswith('["run"')]
        self.assertEqual(len(runs), 2)
        self.assertIn('"--network", "none"', runs[0])


@unittest.skipUnless(os.environ.get("BUGSMITH_DOCKER_TESTS") == "1", "needs a real Docker engine (set BUGSMITH_DOCKER_TESTS=1)")
class RealDockerTest(unittest.TestCase):
    """Runs on CI, where Docker is available: proves the limits hold for real."""

    def setUp(self):
        sandbox._docker_answers.cache_clear()
        self.env = mock.patch.dict(os.environ, {"BUGSMITH_SANDBOX": "docker"})
        self.env.start()

    def tearDown(self):
        self.env.stop()

    def test_limits_hold(self):
        root = project({"a.py": "x = 1\n"})
        ws = Workspace(root)
        self.assertIn("exit code 0\nok", ws.run_python("print('ok')"))
        net = ws.run_python("import socket; socket.create_connection(('1.1.1.1', 53), timeout=3); print('NET OK')")
        self.assertNotIn("NET OK", net)                                 # no network
        write = ws.run_python("open('a.py', 'w').write('hacked'); print('WROTE')")
        self.assertNotIn("WROTE", write)                                # the project is read-only
        self.assertEqual((root / "a.py").read_text(), "x = 1\n")
        who = ws.run_python("import os; print(os.listdir('/work'), os.getuid())")
        self.assertIn("['a.py']", who)
        self.assertNotIn("] 0", who)                                    # never root
        self.assertIn("TIMEOUT", Workspace(root).run_python("while True: pass"))

    def test_javascript_runs_in_the_node_image(self):
        from bugsmith.tools import run_project_tests
        root = project({"package.json": '{"type":"module"}', "cart.js": "export const total = (xs) => xs.length;\n",
                        "test/cart.test.js": 'import { test } from "node:test"; import assert from "node:assert";\n'
                                             'import { total } from "../cart.js";\ntest("t", () => assert.equal(total([1]), 1));\n'})
        self.assertEqual(run_project_tests(root, 60)[:2], (True, True))
        net = Workspace(root).run_node("await fetch('https://example.com'); console.log('NET OK')")
        self.assertNotIn("NET OK", net)                                 # no network for JavaScript either


if __name__ == "__main__":
    unittest.main()
