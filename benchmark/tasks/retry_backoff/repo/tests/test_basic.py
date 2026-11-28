import unittest

from resilient import retry


class TestBasic(unittest.TestCase):
    def test_success_first_try(self):
        @retry(sleep=lambda s: None)
        def ok():
            return 7
        self.assertEqual(ok(), 7)

    def test_recovers_after_one_failure(self):
        calls = []

        @retry(retries=3, sleep=lambda s: None)
        def flaky():
            calls.append(1)
            if len(calls) < 2:
                raise ConnectionError("boom")
            return "ok"
        self.assertEqual(flaky(), "ok")
        self.assertEqual(len(calls), 2)
