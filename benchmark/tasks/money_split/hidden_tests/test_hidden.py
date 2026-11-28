import unittest
from decimal import Decimal

from billing import split_bill, to_cents


class TestHidden(unittest.TestCase):
    def test_issue_example(self):
        self.assertEqual(split_bill("100.00", 3), ["33.34", "33.33", "33.33"])

    def test_float_parsing(self):
        self.assertEqual(to_cents("0.29"), 29)
        self.assertEqual(to_cents("1.15"), 115)
        self.assertEqual(to_cents("19.99"), 1999)
        self.assertEqual(to_cents("5"), 500)
        self.assertEqual(to_cents("0.1"), 10)
        self.assertEqual(split_bill("0.29", 1), ["0.29"])

    def test_sums_always_match(self):
        for total in ["0.01", "1.15", "19.99", "100.00", "7", "1234.56", "0.29"]:
            for n in range(1, 9):
                parts = split_bill(total, n)
                self.assertEqual(len(parts), n)
                self.assertEqual(sum(Decimal(p) for p in parts), Decimal(total), (total, n, parts))
                cents = [to_cents(p) for p in parts]
                self.assertLessEqual(max(cents) - min(cents), 1)
                self.assertEqual(cents, sorted(cents, reverse=True))

    def test_more_people_than_cents(self):
        self.assertEqual(split_bill("0.02", 4), ["0.01", "0.01", "0.00", "0.00"])

    def test_negative_refund(self):
        parts = split_bill("-10.00", 3)
        self.assertEqual(sum(Decimal(p) for p in parts), Decimal("-10.00"))
        self.assertEqual(parts[0], "-3.34")
