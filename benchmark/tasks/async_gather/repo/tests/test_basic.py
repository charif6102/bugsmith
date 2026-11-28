import asyncio
import unittest

from aiotools import amap, bounded_gather


async def value(v):
    return v


class TestBasic(unittest.TestCase):
    def test_instant_jobs(self):
        out = asyncio.run(bounded_gather([lambda: value(1), lambda: value(2), lambda: value(3)], limit=2))
        self.assertEqual(sorted(out), [1, 2, 3])

    def test_amap_single(self):
        async def double(x):
            return 2 * x
        self.assertEqual(asyncio.run(amap(double, [21])), [42])
