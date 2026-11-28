import unittest

from resilient import RetryError, backoff_delays, retry


class Flaky:
    def __init__(self, fail_times, exc=ConnectionError):
        self.calls = 0
        self.fail_times = fail_times
        self.exc = exc

    def __call__(self):
        self.calls += 1
        if self.calls <= self.fail_times:
            raise self.exc(f"fail {self.calls}")
        return "ok"


class TestHidden(unittest.TestCase):
    def test_total_calls(self):
        f, sleeps = Flaky(3), []
        self.assertEqual(retry(retries=3, sleep=sleeps.append)(f)(), "ok")
        self.assertEqual(f.calls, 4)
        self.assertEqual(len(sleeps), 3)

    def test_gives_up(self):
        f, sleeps = Flaky(100), []
        with self.assertRaises(RetryError) as ctx:
            retry(retries=2, base=1, factor=3, max_delay=100, sleep=sleeps.append)(f)()
        self.assertEqual(f.calls, 3)
        self.assertEqual(ctx.exception.attempts, 3)
        self.assertIsInstance(ctx.exception.last_exception, ConnectionError)
        self.assertIs(ctx.exception.__cause__, ctx.exception.last_exception)
        self.assertEqual(sleeps, [1, 3])  # no sleep after the final failure

    def test_backoff_capped(self):
        self.assertEqual(backoff_delays(1, 2, 5, 6), [1, 2, 4, 5, 5, 5])
        self.assertEqual(backoff_delays(0.1, 2, 5, 0), [])

    def test_non_matching_exception_propagates(self):
        f, sleeps = Flaky(1, exc=KeyError), []
        with self.assertRaises(KeyError):
            retry(retries=5, exceptions=(ConnectionError,), sleep=sleeps.append)(f)()
        self.assertEqual(f.calls, 1)
        self.assertEqual(sleeps, [])

    def test_zero_retries(self):
        f = Flaky(1)
        with self.assertRaises(RetryError) as ctx:
            retry(retries=0, sleep=lambda s: None)(f)()
        self.assertEqual(f.calls, 1)
        self.assertEqual(ctx.exception.attempts, 1)

    def test_negative_retries(self):
        with self.assertRaises(ValueError):
            retry(retries=-1)(lambda: 1)

    def test_metadata(self):
        @retry(sleep=lambda s: None)
        def fetch_user(uid):
            """Fetch a user."""
            return uid
        self.assertEqual(fetch_user.__name__, "fetch_user")
        self.assertEqual(fetch_user.__doc__, "Fetch a user.")
        self.assertTrue(hasattr(fetch_user, "__wrapped__"))
        self.assertEqual(fetch_user(5), 5)
