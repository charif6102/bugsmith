import unittest

from jptr import resolve, set_value


class TestBasic(unittest.TestCase):
    def test_resolve(self):
        doc = {"a": {"b": [1, 2, 3]}, "a/b": "slash"}
        self.assertEqual(resolve(doc, "/a/b/1"), 2)
        self.assertEqual(resolve(doc, "/a~1b"), "slash")
        self.assertIs(resolve(doc, ""), doc)

    def test_set_nested(self):
        out = set_value({"a": {"b": 1}}, "/a/b", 2)
        self.assertEqual(out, {"a": {"b": 2}})
