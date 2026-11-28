import time
from typing import Callable


class TokenBucket:
    def __init__(self, rate: float, capacity: int, clock: Callable[[], float] = time.monotonic):
        if rate <= 0 or capacity <= 0:
            raise ValueError("rate and capacity must be positive")
        self.rate = rate
        self.capacity = capacity
        self.clock = clock
        self.tokens = float(capacity)
        self.last = clock()

    def _refill(self) -> None:
        now = self.clock()
        elapsed = max(0.0, now - self.last)
        self.tokens = min(float(self.capacity), self.tokens + elapsed * self.rate)
        self.last = now

    def _check(self, n: int) -> None:
        if n <= 0 or n > self.capacity:
            raise ValueError("n must be between 1 and capacity")

    def try_acquire(self, n: int = 1) -> bool:
        self._check(n)
        self._refill()
        if self.tokens >= n - 1e-9:
            self.tokens = max(0.0, self.tokens - n)
            return True
        return False

    def wait_time(self, n: int = 1) -> float:
        self._check(n)
        self._refill()
        if self.tokens >= n - 1e-9:
            return 0.0
        return (n - self.tokens) / self.rate
