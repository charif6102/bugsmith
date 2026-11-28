import asyncio
from typing import Any, Awaitable, Callable, Iterable


async def bounded_gather(factories: Iterable[Callable[[], Awaitable[Any]]], limit: int | None = None) -> list[Any]:
    """Run the jobs created by ``factories`` with at most ``limit`` running at once."""
    factories = list(factories)
    sem = asyncio.Semaphore(limit or len(factories) or 1)
    results: list[Any] = []

    async def run(factory):
        async with sem:
            results.append(await factory())

    await asyncio.gather(*(run(f) for f in factories))
    return results
