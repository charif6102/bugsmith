import unittest

from routing import Router


class TestHidden(unittest.TestCase):
    def test_specific_route_wins_regardless_of_order(self):
        r = Router()
        r.add("/users/{id}", "user")
        r.add("/users/me", "me")
        self.assertEqual(r.match("/users/me"), ("me", {}))
        self.assertEqual(r.match("/users/7"), ("user", {"id": "7"}))

    def test_tie_first_added_wins(self):
        r = Router()
        r.add("/a/{x}", "first")
        r.add("/a/{y}", "second")
        self.assertEqual(r.match("/a/1"), ("first", {"x": "1"}))

    def test_param_is_one_segment(self):
        r = Router()
        r.add("/users/{id}", "user")
        self.assertIsNone(r.match("/users/5/posts"))
        self.assertIsNone(r.match("/users/"))
        self.assertIsNone(r.match("/users"))

    def test_full_match_only(self):
        r = Router()
        r.add("/api", "api")
        self.assertIsNone(r.match("/api/v2"))
        self.assertIsNone(r.match("/apix"))

    def test_static_is_literal(self):
        r = Router()
        r.add("/files/report.pdf", "report")
        r.add("/c++/(beta)", "weird")
        self.assertIsNone(r.match("/files/reportXpdf"))
        self.assertEqual(r.match("/files/report.pdf"), ("report", {}))
        self.assertEqual(r.match("/c++/(beta)"), ("weird", {}))

    def test_int_converter(self):
        r = Router()
        r.add("/posts/{pid:int}/comments/{cid:int}", "c")
        self.assertEqual(r.match("/posts/12/comments/3"), ("c", {"pid": 12, "cid": 3}))
        self.assertIsNone(r.match("/posts/abc/comments/3"))
        with self.assertRaises(ValueError):
            r.add("/x/{a:uuid}", "bad")

    def test_trailing_slash_and_root(self):
        r = Router()
        r.add("/", "root")
        r.add("/users/{id}", "user")
        self.assertEqual(r.match("/users/5/"), ("user", {"id": "5"}))
        self.assertEqual(r.match("/"), ("root", {}))

    def test_percent_decoding(self):
        r = Router()
        r.add("/files/{name}", "f")
        self.assertEqual(r.match("/files/hello%20world"), ("f", {"name": "hello world"}))
