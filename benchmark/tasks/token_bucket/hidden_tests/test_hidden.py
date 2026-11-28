import unittest

from throttle import TokenBucket


class FakeClock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


class TestHidden(unittest.TestCase):
    def setUp(self):
        self.clock = FakeClock()
        self.b = TokenBucket(rate=2, capacity=5, clock=self.clock)

    def test_burst_is_capacity(self):
        granted = sum(self.b.try_acquire() for _ in range(20))
        self.assertEqual(granted, 5)

    def test_no_overfill_after_idle(self):
        self.clock.t += 3600
        granted = sum(self.b.try_acquire() for _ in range(100))
        self.assertEqual(granted, 5)

    def test_refill_counted_once(self):
        for _ in range(5):
            self.b.try_acquire()
        self.clock.t += 1.0          # +2 tokens
        results = [self.b.try_acquire() for _ in range(5)]
        self.assertEqual(results, [True, True, False, False, False])

    def test_last_token_usable(self):
        for _ in range(4):
            self.assertTrue(self.b.try_acquire())
        self.assertTrue(self.b.try_acquire())
        self.assertFalse(self.b.try_acquire())

    def test_acquire_many(self):
        self.assertTrue(self.b.try_acquire(5))
        self.assertFalse(self.b.try_acquire(1))
        self.clock.t += 1.5
        self.assertTrue(self.b.try_acquire(3))

    def test_wait_time(self):
        self.b.try_acquire(5)
        self.assertAlmostEqual(self.b.wait_time(1), 0.5)
        self.assertAlmostEqual(self.b.wait_time(4), 2.0)
        self.clock.t += 0.5
        self.assertAlmostEqual(self.b.wait_time(1), 0.0)
        self.assertTrue(self.b.try_acquire(1))

    def test_wait_time_does_not_consume(self):
        self.b.wait_time(3)
        self.b.wait_time(3)
        self.assertTrue(self.b.try_acquire(5))

    def test_impossible_requests(self):
        with self.assertRaises(ValueError):
            self.b.try_acquire(6)
        with self.assertRaises(ValueError):
            self.b.wait_time(0)
