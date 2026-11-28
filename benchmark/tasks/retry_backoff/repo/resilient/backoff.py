def backoff_delays(base: float, factor: float, max_delay: float, n: int) -> list[float]:
    """Delays (seconds) to wait before each of ``n`` retries."""
    return [base * factor ** i for i in range(n)]
