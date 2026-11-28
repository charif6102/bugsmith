from datetime import date, timedelta
from typing import Iterable


def is_business_day(d: date, holidays: Iterable[date] = ()) -> bool:
    return d.weekday() < 5 and d not in set(holidays)


def business_days_between(start: date, end: date, holidays: Iterable[date] = ()) -> int:
    hol = set(holidays)
    if end < start:
        return -business_days_between(end, start, hol)
    count = 0
    d = start
    while d < end:
        if is_business_day(d, hol):
            count += 1
        d += timedelta(days=1)
    return count


def add_business_days(start: date, n: int, holidays: Iterable[date] = ()) -> date:
    hol = set(holidays)
    step = timedelta(days=1 if n >= 0 else -1)
    remaining = abs(n)
    d = start
    while remaining > 0:
        d += step
        if is_business_day(d, hol):
            remaining -= 1
    return d
