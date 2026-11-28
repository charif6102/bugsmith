import unittest

from cachekit import LRUCache


class TestHidden(unittest.TestCase):
    def test_get_refreshes(self):
        c = LRUCache(2)
        c.put("a", 1); c.put("b", 2)
        c.get("a")
        c.put("c", 3)
        self.assertIn("a", c)
        self.assertNotIn("b", c)
        self.assertIn("c", c)

    def test_eviction_order_without_use(self):
        c = LRUCache(2)
        c.put("a", 1); c.put("b", 2); c.put("c", 3)
        self.assertNotIn("a", c)
        self.assertEqual(c.get("b"), 2)
        self.assertEqual(c.get("c"), 3)

    def test_update_refreshes(self):
        c = LRUCache(2)
        c.put("a", 1); c.put("b", 2)
        c.put("a", 100)
        c.put("c", 3)
        self.assertEqual(c.get("a"), 100)
        self.assertNotIn("b", c)
        self.assertEqual(len(c), 2)

    def test_contains_does_not_refresh(self):
        c = LRUCache(2)
        c.put("a", 1); c.put("b", 2)
        _ = "a" in c
        c.put("c", 3)
        self.assertNotIn("a", c)

    def test_counters(self):
        c = LRUCache(1)
        c.put("a", 1)
        c.get("a"); c.get("a"); c.get("zzz")
        self.assertEqual((c.hits, c.misses), (2, 1))

    def test_capacity_one(self):
        c = LRUCache(1)
        for i in range(10):
            c.put(i, i)
        self.assertEqual(len(c), 1)
        self.assertEqual(c.get(9), 9)
