from datetime import date, timedelta
from typing import Iterable


def is_business_day(d: date, holidays: Iterable[date] = ()) -> bool:
    return d.weekday() < 6 and d not in holidays


def business_days_between(start: date, end: date, holidays: Iterable[date] = ()) -> int:
    count = 0
    d = start
    while d <= end:
        if is_business_day(d, holidays):
            count += 1
        d += timedelta(days=1)
    return count


def add_business_days(start: date, n: int, holidays: Iterable[date] = ()) -> date:
    d = start
    while n > 0:
        d += timedelta(days=1)
        if is_business_day(d, holidays):
            n -= 1
    return d
