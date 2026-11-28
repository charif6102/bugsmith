import asyncio
import unittest

from aiotools import amap, bounded_gather


class Probe:
    def __init__(self):
        self.running = 0
        self.peak = 0
        self.started = []
        self.finished = []
        self.cancelled = []

    def job(self, i, delay, result=None, exc=None):
        async def run():
            self.started.append(i)
            self.running += 1
            self.peak = max(self.peak, self.running)
            try:
                await asyncio.sleep(delay)
                if exc:
                    raise exc
                self.finished.append(i)
                return i if result is None else result
            except asyncio.CancelledError:
                self.cancelled.append(i)
                raise
            finally:
                self.running -= 1
        return run


class TestHidden(unittest.TestCase):
    def test_input_order(self):
        p = Probe()
        out = asyncio.run(bounded_gather([p.job(i, 0.01 * (5 - i)) for i in range(5)], limit=3))
        self.assertEqual(out, [0, 1, 2, 3, 4])

    def test_limit_respected_and_used(self):
        p = Probe()
        asyncio.run(bounded_gather([p.job(i, 0.01) for i in range(10)], limit=3))
        self.assertEqual(p.peak, 3)

    def test_no_limit(self):
        p = Probe()
        asyncio.run(bounded_gather([p.job(i, 0.01) for i in range(8)]))
        self.assertEqual(p.peak, 8)

    def test_invalid_limit(self):
        with self.assertRaises(ValueError):
            asyncio.run(bounded_gather([], limit=0))

    def test_empty(self):
        self.assertEqual(asyncio.run(bounded_gather([], limit=2)), [])

    def test_lazy_factories(self):
        created = []

        def factory(i):
            def make():
                created.append(i)
                return asyncio.sleep(0.01, result=i)
            return make

        async def main():
            task = asyncio.ensure_future(bounded_gather([factory(i) for i in range(6)], limit=2))
            await asyncio.sleep(0.001)
            early = list(created)
            res = await task
            return early, res
        early, res = asyncio.run(main())
        self.assertLessEqual(len(early), 2)
        self.assertEqual(res, list(range(6)))

    def test_failure_cancels_others(self):
        p = Probe()

        async def main():
            jobs = [p.job(0, 0.5), p.job(1, 0.01, exc=RuntimeError("boom")), p.job(2, 0.5), p.job(3, 0.01)]
            with self.assertRaises(RuntimeError):
                await bounded_gather(jobs, limit=3)
            await asyncio.sleep(0.6)  # anything still running would finish now
        asyncio.run(main())
        self.assertNotIn(0, p.finished)
        self.assertNotIn(2, p.finished)
        self.assertIn(0, p.cancelled)
        self.assertNotIn(3, p.started)

    def test_amap_late_binding(self):
        async def fetch(x):
            await asyncio.sleep(0.01 * (5 - x))
            return x * 10
        self.assertEqual(asyncio.run(amap(fetch, [1, 2, 3, 4], limit=2)), [10, 20, 30, 40])

    def test_amap_generator(self):
        async def sq(x):
            return x * x
        self.assertEqual(asyncio.run(amap(sq, (i for i in range(5)), limit=10)), [0, 1, 4, 9, 16])
