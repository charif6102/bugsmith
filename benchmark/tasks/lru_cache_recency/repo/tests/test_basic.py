import unittest

from cachekit import LRUCache


class TestBasic(unittest.TestCase):
    def test_put_get(self):
        c = LRUCache(3)
        c.put("x", 10)
        self.assertEqual(c.get("x"), 10)
        self.assertIsNone(c.get("missing"))
        self.assertEqual(len(c), 1)

    def test_invalid_capacity(self):
        with self.assertRaises(ValueError):
            LRUCache(0)
