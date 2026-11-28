import unittest
from datetime import date

from workdays import add_business_days, is_business_day, load_holidays


class TestBasic(unittest.TestCase):
    def test_weekday(self):
        self.assertTrue(is_business_day(date(2026, 11, 25)))   # Wednesday
        self.assertFalse(is_business_day(date(2026, 11, 29)))  # Sunday

    def test_add_midweek(self):
        self.assertEqual(add_business_days(date(2026, 11, 23), 2), date(2026, 11, 25))

    def test_load_holidays(self):
        self.assertEqual(list(load_holidays(["2026-12-25", "", "# none"])), [date(2026, 12, 25)])
