import unittest
from datetime import date, timedelta

from workdays import add_business_days, business_days_between, is_business_day, load_holidays

MON = date(2026, 11, 23)
FRI = date(2026, 11, 27)
SAT = date(2026, 11, 28)
NEXT_MON = date(2026, 11, 30)


class TestHidden(unittest.TestCase):
    def test_saturday(self):
        self.assertFalse(is_business_day(SAT))

    def test_between_week(self):
        self.assertEqual(business_days_between(MON, NEXT_MON), 5)
        self.assertEqual(business_days_between(MON, MON), 0)
        self.assertEqual(business_days_between(FRI, NEXT_MON), 1)
        self.assertEqual(business_days_between(SAT, NEXT_MON), 0)

    def test_between_negative(self):
        self.assertEqual(business_days_between(NEXT_MON, MON), -5)
        for a in range(0, 15):
            for b in range(0, 15):
                x, y = MON + timedelta(a), MON + timedelta(b)
                self.assertEqual(business_days_between(x, y), -business_days_between(y, x))

    def test_add_over_weekend(self):
        self.assertEqual(add_business_days(FRI, 1), NEXT_MON)
        self.assertEqual(add_business_days(MON, 5), NEXT_MON)
        self.assertEqual(add_business_days(SAT, 1), NEXT_MON)

    def test_add_zero_and_negative(self):
        self.assertEqual(add_business_days(SAT, 0), SAT)
        self.assertEqual(add_business_days(NEXT_MON, -1), FRI)
        self.assertEqual(add_business_days(NEXT_MON, -5), MON)

    def test_holidays(self):
        hol = [date(2026, 11, 26)]  # Thursday
        self.assertEqual(business_days_between(MON, NEXT_MON, hol), 4)
        self.assertEqual(add_business_days(date(2026, 11, 25), 1, hol), FRI)

    def test_holidays_generator_consumed_once(self):
        gen = load_holidays(["2026-11-26", "2026-11-27"])
        self.assertEqual(business_days_between(MON, NEXT_MON, gen), 3)
        gen2 = load_holidays(["2026-11-26", "2026-11-27"])
        self.assertEqual(add_business_days(date(2026, 11, 25), 1, gen2), NEXT_MON)

    def test_consistency(self):
        for n in range(-20, 21):
            d = add_business_days(MON, n)
            if n:
                self.assertTrue(is_business_day(d))
            self.assertEqual(business_days_between(MON, d), n)
