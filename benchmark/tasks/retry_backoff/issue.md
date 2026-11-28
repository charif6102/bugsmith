# `@retry` is unreliable

We wrap flaky network calls with `@retry(retries=3)`. Problems seen in production:

- With `retries=3` the function is called only 3 times; it should be called up to **4** times
  (1 initial call + 3 retries).
- After the last failed call it still sleeps, wasting time before raising.
- Backoff delays grow forever: `base=1, factor=2` waited 512 s once, although `max_delay=5`.
- The decorated function loses its `__name__` and docstring, which breaks our logging.

Expected behaviour of `retry(retries=3, exceptions=(Exception,), base=0.1, factor=2.0, max_delay=5.0, sleep=time.sleep)`:
- the function is called at most `1 + retries` times and the first successful result is returned;
- only exceptions that are instances of `exceptions` cause a retry; any other exception propagates
  immediately, unchanged, without sleeping;
- before retry number *i* (starting at 0) it sleeps `min(base * factor**i, max_delay)` seconds;
  it never sleeps after the final failure; `backoff_delays(base, factor, max_delay, n)` returns
  that list of `n` delays;
- when every call failed it raises `RetryError` with `.attempts` (number of calls made) and
  `.last_exception`, chained so that `err.__cause__ is err.last_exception`;
- `retries=0` means exactly one call; a negative `retries` raises `ValueError` when decorating;
- the wrapper keeps the wrapped function's `__name__`, `__doc__` and `__wrapped__`.
