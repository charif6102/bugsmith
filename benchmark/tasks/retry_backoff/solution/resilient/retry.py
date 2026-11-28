import functools
import time
from typing import Any, Callable

from .backoff import backoff_delays


class RetryError(Exception):
    def __init__(self, attempts: int, last_exception: BaseException):
        super().__init__(f"gave up after {attempts} attempts: {last_exception!r}")
        self.attempts = attempts
        self.last_exception = last_exception


def retry(retries: int = 3, exceptions: tuple = (Exception,), base: float = 0.1, factor: float = 2.0,
          max_delay: float = 5.0, sleep: Callable[[float], Any] = time.sleep):
    if retries < 0:
        raise ValueError("retries must be >= 0")

    def decorator(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            delays = backoff_delays(base, factor, max_delay, retries)
            last = None
            for attempt in range(retries + 1):
                try:
                    return fn(*args, **kwargs)
                except exceptions as e:
                    last = e
                    if attempt < retries:
                        sleep(delays[attempt])
            raise RetryError(retries + 1, last) from last
        return wrapper
    return decorator
