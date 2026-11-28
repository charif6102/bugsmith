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
        elapsed = now - self.last
        self.tokens = self.tokens + elapsed * self.rate

    def try_acquire(self, n: int = 1) -> bool:
        self._refill()
        if self.tokens > n:
            self.tokens -= n
            return True
        return False

    def wait_time(self, n: int = 1) -> float:
        self._refill()
        if self.tokens >= n:
            return 0.0
        return (n - self.tokens) / self.rate
