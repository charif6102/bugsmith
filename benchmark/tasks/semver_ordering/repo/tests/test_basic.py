import unittest

from semver_tools import latest, parse


class TestBasic(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(str(parse("v1.2.3")), "1.2.3")

    def test_latest_simple(self):
        self.assertEqual(latest(["1.0.0", "1.2.0", "1.1.5"]), "1.2.0")

    def test_latest_empty(self):
        self.assertIsNone(latest([]))
