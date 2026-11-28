import copy
import unittest

from jptr import JsonPointerError, escape, resolve, set_value, unescape

RFC_DOC = {"foo": ["bar", "baz"], "": 0, "a/b": 1, "c%d": 2, "e^f": 3, "g|h": 4, "i\\j": 5,
           "k\"l": 6, " ": 7, "m~n": 8}


class TestHidden(unittest.TestCase):
    def test_rfc_examples(self):
        cases = {"": RFC_DOC, "/foo": ["bar", "baz"], "/foo/0": "bar", "/": 0, "/a~1b": 1, "/c%d": 2,
                 "/e^f": 3, "/g|h": 4, "/i\\j": 5, "/k\"l": 6, "/ ": 7, "/m~0n": 8}
        for ptr, expected in cases.items():
            self.assertEqual(resolve(RFC_DOC, ptr), expected, ptr)

    def test_unescape_order(self):
        self.assertEqual(unescape("~01"), "~1")
        self.assertEqual(resolve({"~1": 3}, "/~01"), 3)
        for s in ["~1", "a/b~c", "~~//", "~0~1", ""]:
            self.assertEqual(unescape(escape(s)), s)

    def test_invalid_pointer(self):
        with self.assertRaises(JsonPointerError):
            resolve({"a": 1}, "a")

    def test_bad_indexes(self):
        doc = {"l": [10, 20]}
        for tok in ["-1", "01", "+1", " 1", "2", "x", "-"]:
            with self.assertRaises(JsonPointerError, msg=tok):
                resolve(doc, "/l/" + tok)

    def test_missing_and_scalar(self):
        with self.assertRaises(JsonPointerError):
            resolve({"a": 1}, "/b")
        with self.assertRaises(JsonPointerError):
            resolve({"a": 1}, "/a/b")
        with self.assertRaises(LookupError):
            resolve({}, "/nope")

    def test_set_top_level_and_no_mutation(self):
        doc = {"a": {"b": [1, 2]}}
        snap = copy.deepcopy(doc)
        out = set_value(doc, "/x", 5)
        self.assertEqual(out, {"a": {"b": [1, 2]}, "x": 5})
        out2 = set_value(doc, "/a/b/-", 3)
        self.assertEqual(out2["a"]["b"], [1, 2, 3])
        out3 = set_value(doc, "/a/b/0", 9)
        self.assertEqual(out3["a"]["b"], [9, 2])
        self.assertEqual(doc, snap)
        out3["a"]["b"].append(100)
        self.assertEqual(doc, snap)

    def test_set_errors(self):
        with self.assertRaises(JsonPointerError):
            set_value({"l": [1]}, "/l/5", 0)
        with self.assertRaises(JsonPointerError):
            set_value({"a": 1}, "/missing/x", 0)
        self.assertEqual(set_value({"a": 1}, "", [1]), [1])

    def test_set_escaped_key(self):
        self.assertEqual(set_value({"a/b": {"~": 1}}, "/a~1b/~0", 2), {"a/b": {"~": 2}})
