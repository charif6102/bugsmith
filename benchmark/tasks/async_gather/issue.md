# `bounded_gather` / `amap` give wrong results under load

`aiotools` runs async jobs with a concurrency limit. We found several problems:

```python
async def fetch(x):
    await asyncio.sleep(0.01 * (5 - x))
    return x * 10

await amap(fetch, [1, 2, 3, 4], limit=2)
# returned [40, 40, 40, 40]  (!)  expected [10, 20, 30, 40]
```

Even with `bounded_gather` directly, results come back in *completion* order instead of input order.
And when one job raises, the other jobs keep running in the background (we saw writes happen
after the request had already failed).

Requirements for `bounded_gather(factories, limit=None)` (each factory is a zero-argument callable
returning an awaitable) and `amap(fn, items, limit=None)`:
- results are returned in the **same order as the input**;
- at most `limit` jobs run at the same time, and `limit` jobs do run concurrently when there is enough
  work; `limit=None` means no limit; `limit < 1` raises `ValueError`;
- a factory is called only when its job actually starts (never more than `limit` started early);
- if any job raises, all other running jobs are cancelled, jobs that have not started are never
  started, and the original exception propagates;
- an empty input returns `[]`;
- `amap(fn, items, limit)` returns `[await fn(x) for x in items]` but with the concurrency limit.
