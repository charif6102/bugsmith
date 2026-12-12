"""`bugsmith apply`: copies a website fix into the real project, refuses files edited meanwhile, and can undo."""
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from bugsmith.cli import _changed_files, main


def run(*argv: str) -> tuple[int, dict]:
    out = io.StringIO()
    code = 0
    with redirect_stdout(out):
        try:
            main(list(argv))
        except SystemExit as e:
            code = int(e.code or 0)
    return code, json.loads(out.getvalue().strip().splitlines()[-1])


class FixApplyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.repo = self.tmp / "project"
        (self.repo / "pkg").mkdir(parents=True)
        (self.repo / "pkg" / "a.py").write_text("x = 1\n")
        (self.repo / "pkg" / "old.py").write_text("gone = True\n")
        self.work = self.tmp / "work"
        shutil.copytree(self.repo, self.work / "before")
        shutil.copytree(self.repo, self.work / "after")
        (self.work / "after" / "pkg" / "a.py").write_text("x = 2\n")       # edited
        (self.work / "after" / "pkg" / "new.py").write_text("y = 3\n")     # added
        (self.work / "after" / "pkg" / "old.py").unlink()                  # removed

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_changed_files_lists_edits_additions_and_removals(self):
        self.assertEqual(_changed_files(self.work / "before", self.work / "after"), ["pkg/a.py", "pkg/new.py", "pkg/old.py"])

    def test_apply_then_undo_restores_everything(self):
        code, r = run("apply", "--workdir", str(self.work), "--repo", str(self.repo))
        self.assertEqual((code, r["ok"]), (0, True))
        self.assertEqual((self.repo / "pkg" / "a.py").read_text(), "x = 2\n")
        self.assertTrue((self.repo / "pkg" / "new.py").exists())
        self.assertFalse((self.repo / "pkg" / "old.py").exists())
        code, r = run("apply", "--workdir", str(self.work), "--repo", str(self.repo), "--revert")
        self.assertEqual((code, r["ok"]), (0, True))
        self.assertEqual((self.repo / "pkg" / "a.py").read_text(), "x = 1\n")
        self.assertFalse((self.repo / "pkg" / "new.py").exists())
        self.assertEqual((self.repo / "pkg" / "old.py").read_text(), "gone = True\n")

    def test_refuses_to_overwrite_a_file_the_user_edited(self):
        (self.repo / "pkg" / "a.py").write_text("x = 'mine'\n")
        code, r = run("apply", "--workdir", str(self.work), "--repo", str(self.repo))
        self.assertEqual(code, 2)
        self.assertEqual(r["error"], "changed_since")
        self.assertEqual(r["files"], ["pkg/a.py"])
        self.assertEqual((self.repo / "pkg" / "a.py").read_text(), "x = 'mine'\n")
        self.assertTrue((self.repo / "pkg" / "old.py").exists())  # nothing was half-applied


if __name__ == "__main__":
    unittest.main()
