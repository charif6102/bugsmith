from .money import format_cents, to_cents


def split_bill(total: str, n: int) -> list[str]:
    """Split ``total`` into ``n`` parts."""
    if n <= 0:
        raise ValueError("n must be positive")
    cents = to_cents(total)
    sign = -1 if cents < 0 else 1
    share, rest = divmod(abs(cents), n)
    parts = [share + 1 if i < rest else share for i in range(n)]
    return [format_cents(sign * p) for p in parts]
