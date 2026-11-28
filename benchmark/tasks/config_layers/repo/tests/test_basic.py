import unittest

from layered import build_config, deep_merge


class TestBasic(unittest.TestCase):
    def test_flat_merge(self):
        self.assertEqual(deep_merge({"a": 1, "b": 2}, {"b": 3, "c": 4}), {"a": 1, "b": 3, "c": 4})

    def test_delete_with_none(self):
        self.assertEqual(deep_merge({"a": 1, "b": 2}, {"a": None}), {"b": 2})

    def test_layers(self):
        self.assertEqual(build_config({"debug": False}, {"debug": True}, {}), {"debug": True})

    def test_env_top_level(self):
        self.assertEqual(build_config({"name": "x"}, {"APP__NAME": "svc", "HOME": "/root"}), {"name": "svc"})
