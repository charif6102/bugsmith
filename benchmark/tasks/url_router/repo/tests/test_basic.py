import unittest

from routing import Router


class TestBasic(unittest.TestCase):
    def setUp(self):
        self.r = Router()
        self.r.add("/health", "health")
        self.r.add("/users/{id}", "user")

    def test_static(self):
        self.assertEqual(self.r.match("/health"), ("health", {}))

    def test_param(self):
        self.assertEqual(self.r.match("/users/42"), ("user", {"id": "42"}))

    def test_no_match(self):
        self.assertIsNone(self.r.match("/nothing"))
