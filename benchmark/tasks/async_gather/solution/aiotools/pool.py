import asyncio
from typing import Any, Awaitable, Callable, Iterable


async def bounded_gather(factories: Iterable[Callable[[], Awaitable[Any]]], limit: int | None = None) -> list[Any]:
    """Run the jobs created by ``factories`` with at most ``limit`` running at once."""
    factories = list(factories)
    if limit is not None and limit < 1:
        raise ValueError("limit must be >= 1")
    if not factories:
        return []
    sem = asyncio.Semaphore(limit or len(factories))
    results: list[Any] = [None] * len(factories)
    failed = False

    async def run(i: int, factory) -> None:
        nonlocal failed
        async with sem:
            if failed:  # a job already failed: never start new ones
                return
            try:
                results[i] = await factory()
            except BaseException:
                failed = True  # set before the semaphore is released
                raise

    tasks = [asyncio.ensure_future(run(i, f)) for i, f in enumerate(factories)]
    try:
        await asyncio.gather(*tasks)
    except BaseException:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return results
