from typing import Any, Awaitable, Callable, Iterable

from .pool import bounded_gather


async def amap(fn: Callable[[Any], Awaitable[Any]], items: Iterable[Any], limit: int | None = None) -> list[Any]:
    factories = [lambda item=item: fn(item) for item in items]
    return await bounded_gather(factories, limit)
