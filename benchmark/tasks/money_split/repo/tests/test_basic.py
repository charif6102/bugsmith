import unittest

from billing import format_cents, split_bill


class TestBasic(unittest.TestCase):
    def test_even_split(self):
        self.assertEqual(split_bill("10.00", 2), ["5.00", "5.00"])

    def test_format(self):
        self.assertEqual(format_cents(1999), "19.99")
        self.assertEqual(format_cents(5), "0.05")

    def test_invalid_n(self):
        with self.assertRaises(ValueError):
            split_bill("10.00", 0)
