from datetime import date
from typing import Iterable, Iterator


def load_holidays(lines: Iterable[str]) -> Iterator[date]:
    """Parse ISO dates, one per line; blank lines and # comments are skipped."""
    for line in lines:
        line = line.split("#", 1)[0].strip()
        if line:
            yield date.fromisoformat(line)
