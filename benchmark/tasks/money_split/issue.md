# split_bill loses money

When we split a bill between people, the parts don't add up to the total.

```python
>>> split_bill("100.00", 3)
['33.33', '33.33', '33.33']     # 99.99 -- one cent disappeared!
>>> split_bill("0.29", 1)
['0.28']                         # ???
```

Requirements:
- The parts must always add up to **exactly** the total.
- Parts may differ by at most one cent; the larger parts come first,
  e.g. `split_bill("100.00", 3) == ["33.34", "33.33", "33.33"]`.
- Amounts are strings with up to 2 decimals (e.g. "19.99", "5", "0.1"), possibly negative for refunds.
- `n <= 0` raises `ValueError`.
