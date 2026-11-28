from typing import Any, Awaitable, Callable, Iterable

from .pool import bounded_gather


async def amap(fn: Callable[[Any], Awaitable[Any]], items: Iterable[Any], limit: int | None = None) -> list[Any]:
    factories = []
    for item in items:
        factories.append(lambda: fn(item))
    return await bounded_gather(factories, limit)
