# TokenBucket lets through way too many requests

We use `TokenBucket(rate=2, capacity=5)` (2 tokens per second, burst of 5) to protect an API.

1. After the service has been idle for a while, a client can suddenly make hundreds of requests.
2. Calling `try_acquire()` several times in a row without time passing grants more tokens than
   it should, as if time was counted twice.
3. A client can never spend the very last token: with exactly 1 token left, `try_acquire()` returns `False`.

Expected behaviour:
- the bucket starts full and never holds more than `capacity` tokens;
- tokens refill continuously at `rate` per second of elapsed time, counted once;
- `try_acquire(n)` succeeds (and removes `n` tokens) iff at least `n` tokens are available;
- `wait_time(n)` returns the seconds until `n` tokens will be available (0.0 if available now)
  and does not consume tokens;
- asking for `n > capacity` (or `n <= 0`) raises `ValueError`, since it could never succeed.

The class accepts a `clock` callable so it can be tested without sleeping.
