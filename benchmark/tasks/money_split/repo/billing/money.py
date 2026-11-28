"""Money helpers. All arithmetic is done in integer cents."""


def to_cents(amount: str) -> int:
    """Convert a decimal string like "19.99" into integer cents."""
    return int(float(amount) * 100)


def format_cents(cents: int) -> str:
    """Format integer cents as a string with two decimals."""
    sign = "-" if cents < 0 else ""
    cents = abs(cents)
    return f"{sign}{cents // 100}.{cents % 100:02d}"
