import unittest

from minicsv import parse, parse_line


class TestBasic(unittest.TestCase):
    def test_simple(self):
        self.assertEqual(parse("a,b,c\n1,2,3\n"), [["a", "b", "c"], ["1", "2", "3"]])

    def test_quoted_delimiter(self):
        self.assertEqual(parse_line('x,"y,z"'), ["x", "y,z"])

    def test_semicolon(self):
        self.assertEqual(parse_line("a;b", delimiter=";"), ["a", "b"])
