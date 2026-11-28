from .money import format_cents, to_cents


def split_bill(total: str, n: int) -> list[str]:
    """Split ``total`` into ``n`` parts."""
    if n <= 0:
        raise ValueError("n must be positive")
    cents = to_cents(total)
    share = cents // n
    return [format_cents(share) for _ in range(n)]
