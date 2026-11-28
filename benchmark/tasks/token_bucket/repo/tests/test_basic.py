import unittest

from throttle import TokenBucket


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class TestBasic(unittest.TestCase):
    def test_starts_with_tokens(self):
        b = TokenBucket(rate=1, capacity=3, clock=FakeClock())
        self.assertTrue(b.try_acquire())

    def test_invalid(self):
        with self.assertRaises(ValueError):
            TokenBucket(rate=0, capacity=1)

    def test_wait_time_when_available(self):
        b = TokenBucket(rate=1, capacity=3, clock=FakeClock())
        self.assertEqual(b.wait_time(), 0.0)
