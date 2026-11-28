# Deadlines computed by `workdays` are wrong

Customers are complaining that SLA deadlines are off:

```python
from datetime import date
business_days_between(date(2026, 11, 23), date(2026, 11, 30))  # Mon -> next Mon
# returns 7, expected 5
add_business_days(date(2026, 11, 27), 1)                         # Friday + 1 business day
# returns Saturday 2026-11-28, expected Monday 2026-11-30
add_business_days(date(2026, 11, 30), -1)
# returns 2026-11-30 unchanged, expected Friday 2026-11-27
```

Rules (Saturday and Sunday are never business days):
- `is_business_day(d, holidays=())` – True for Monday–Friday dates not in `holidays`.
- `business_days_between(start, end, holidays=())` counts business days `d` with
  `start <= d < end` (start inclusive, end exclusive). If `end < start` the result is negative:
  `business_days_between(b, a) == -business_days_between(a, b)`.
- `add_business_days(start, n, holidays=())` moves `n` business days forward (or backward if `n` is
  negative), skipping weekends and holidays. `n == 0` returns `start` unchanged.
- `holidays` may be any iterable of `date` objects (list, set, generator, or the result of
  `load_holidays`).
