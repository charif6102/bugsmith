import random
import unittest

from semver_tools import latest, parse, sort_versions


SPEC_ORDER = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta",
              "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"]


class TestHidden(unittest.TestCase):
    def test_numeric_compare(self):
        self.assertEqual(latest(["1.9.0", "1.10.0", "1.2.3"]), "1.10.0")
        self.assertEqual(latest(["9.0.0", "10.0.0"]), "10.0.0")
        self.assertEqual(latest(["0.0.9", "0.0.10"]), "0.0.10")

    def test_spec_order(self):
        shuffled = SPEC_ORDER[:]
        random.Random(42).shuffle(shuffled)
        self.assertEqual(sort_versions(shuffled), SPEC_ORDER)

    def test_prerelease_before_release(self):
        self.assertLess(parse("1.0.0-rc.1"), parse("1.0.0"))
        self.assertLess(parse("1.0.0"), parse("1.0.1-alpha"))

    def test_latest_prerelease_flag(self):
        vs = ["1.0.0", "1.1.0-beta", "0.9.0"]
        self.assertEqual(latest(vs), "1.0.0")
        self.assertEqual(latest(vs, include_prerelease=True), "1.1.0-beta")

    def test_build_metadata_ignored(self):
        self.assertEqual(parse("1.0.0+build.1"), parse("1.0.0+build.2"))
        self.assertFalse(parse("1.0.0+zzz") < parse("1.0.0"))
        self.assertEqual(latest(["1.0.0+exp.sha.5114f85", "0.9.9"]).split("+")[0], "1.0.0")

    def test_v_prefix(self):
        self.assertEqual(latest(["v2.0.0", "v10.0.0"]), "10.0.0")

    def test_prerelease_with_hyphen(self):
        self.assertLess(parse("1.0.0-x-y-z.1"), parse("1.0.0"))
