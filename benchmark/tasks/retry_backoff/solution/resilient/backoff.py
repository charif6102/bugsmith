def backoff_delays(base: float, factor: float, max_delay: float, n: int) -> list[float]:
    """Delays (seconds) to wait before each of ``n`` retries."""
    return [min(base * factor ** i, max_delay) for i in range(n)]
