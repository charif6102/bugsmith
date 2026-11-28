import copy
import unittest

from layered import build_config, deep_merge, env_overrides


class TestHidden(unittest.TestCase):
    def test_issue_example(self):
        defaults = {"db": {"host": "localhost", "pool": {"min": 1, "max": 5}}}
        snapshot = copy.deepcopy(defaults)
        cfg = build_config(defaults, {"db": {"pool": {"max": 50}}}, {})
        self.assertEqual(cfg["db"]["pool"], {"min": 1, "max": 50})
        self.assertEqual(cfg["db"]["host"], "localhost")
        self.assertEqual(defaults, snapshot)

    def test_no_mutation_any_argument(self):
        base = {"a": {"b": {"c": 1}}, "tags": ["x"]}
        over = {"a": {"b": {"d": 2}}, "extra": {"k": [1]}}
        b0, o0 = copy.deepcopy(base), copy.deepcopy(over)
        out = deep_merge(base, over)
        out["a"]["b"]["c"] = 999
        out["tags"].append("y")
        out["extra"]["k"].append(2)
        self.assertEqual(base, b0)
        self.assertEqual(over, o0)

    def test_lists_replace(self):
        self.assertEqual(deep_merge({"l": [1, 2]}, {"l": [3]}), {"l": [3]})

    def test_dict_replaces_scalar_and_back(self):
        self.assertEqual(deep_merge({"a": 1}, {"a": {"x": 1}}), {"a": {"x": 1}})
        self.assertEqual(deep_merge({"a": {"x": 1}}, {"a": 5}), {"a": 5})

    def test_nested_delete(self):
        self.assertEqual(deep_merge({"a": {"b": 1, "c": 2}}, {"a": {"b": None}}), {"a": {"c": 2}})

    def test_env_double_underscore(self):
        self.assertEqual(env_overrides({"APP__DB__MAX_CONN": "20"}), {"db": {"max_conn": 20}})

    def test_env_types(self):
        out = env_overrides({"APP__A": "true", "APP__B": "FALSE", "APP__C": "-3", "APP__D": "3.5",
                             "APP__E": "hello", "OTHER": "1", "APP_X": "1"})
        self.assertEqual(out, {"a": True, "b": False, "c": -3, "d": "3.5", "e": "hello"})

    def test_env_wins_over_layers(self):
        cfg = build_config({"db": {"host": "a", "port": 1}}, {"db": {"host": "b"}},
                           {"APP__DB__HOST": "c", "APP__DB__SSL__ENABLED": "true"})
        self.assertEqual(cfg, {"db": {"host": "c", "port": 1, "ssl": {"enabled": True}}})

    def test_repeated_builds_independent(self):
        defaults = {"db": {"host": "localhost"}}
        build_config(defaults, {"db": {"host": "prod"}}, {})
        cfg2 = build_config(defaults, {}, {})
        self.assertEqual(cfg2["db"]["host"], "localhost")
