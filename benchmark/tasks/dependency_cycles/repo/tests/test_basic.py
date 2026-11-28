import unittest

from depgraph import CycleError, parse_manifest


class TestBasic(unittest.TestCase):
    def test_parse(self):
        text = "# my app\nweb: http, json\nhttp: socket  # transport\n"
        self.assertEqual(parse_manifest(text), {"web": ["http", "json"], "http": ["socket"]})

    def test_cycle_error_message(self):
        err = CycleError(["a", "b", "a"])
        self.assertEqual(err.cycle, ["a", "b", "a"])
        self.assertIn("a -> b -> a", str(err))
