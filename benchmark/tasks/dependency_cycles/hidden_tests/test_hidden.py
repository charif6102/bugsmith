import unittest

from depgraph import CycleError, install_order, parse_manifest, resolve


def assert_valid(tc, deps, order):
    tc.assertEqual(len(order), len(set(order)), f"duplicates in {order}")
    pos = {p: i for i, p in enumerate(order)}
    for pkg, ds in deps.items():
        for d in ds:
            tc.assertLess(pos[d], pos[pkg], f"{d} must come before {pkg} in {order}")


def is_rotation_of_cycle(cycle, members):
    return cycle[0] == cycle[-1] and set(cycle[:-1]) == set(members) and len(cycle) == len(members) + 1


class TestHidden(unittest.TestCase):
    def test_diamond(self):
        order = resolve("app: a, b\na: core\nb: core\ncore:\n")
        self.assertEqual(order, ["core", "a", "b", "app"])

    def test_implicit_leaf(self):
        self.assertEqual(resolve("app: left_pad\n"), ["left_pad", "app"])

    def test_empty_deps(self):
        self.assertEqual(parse_manifest("logger:\n"), {"logger": []})
        self.assertEqual(resolve("logger:\n"), ["logger"])

    def test_alphabetical_ties(self):
        self.assertEqual(resolve("b:\na:\n"), ["a", "b"])
        self.assertEqual(resolve("z: m, a\nm:\na:\n"), ["a", "m", "z"])

    def test_cycle(self):
        with self.assertRaises(CycleError) as ctx:
            resolve("a: b\nb: c\nc: a\n")
        self.assertTrue(is_rotation_of_cycle(ctx.exception.cycle, ["a", "b", "c"]), ctx.exception.cycle)

    def test_cycle_not_including_entry(self):
        with self.assertRaises(CycleError) as ctx:
            resolve("app: x\nx: y\ny: x\n")
        self.assertTrue(is_rotation_of_cycle(ctx.exception.cycle, ["x", "y"]), ctx.exception.cycle)

    def test_self_cycle(self):
        with self.assertRaises(CycleError) as ctx:
            install_order({"a": ["a"]})
        self.assertEqual(ctx.exception.cycle, ["a", "a"])

    def test_large_graph(self):
        deps = {f"p{i}": [f"p{j}" for j in range(max(0, i - 3), i)] for i in range(300)}
        order = install_order(deps)
        assert_valid(self, deps, order)
        self.assertEqual(len(order), 300)

    def test_long_chain_no_recursion_limit(self):
        deps = {f"n{i}": [f"n{i + 1}"] for i in range(3000)}
        order = install_order(deps)
        self.assertEqual(order[0], "n3000")
        self.assertEqual(order[-1], "n0")
