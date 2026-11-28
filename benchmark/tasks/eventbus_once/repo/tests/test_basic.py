import unittest

from eventbus import EventBus


class TestBasic(unittest.TestCase):
    def test_emit_results(self):
        bus = EventBus()
        bus.subscribe("x", lambda v: v * 2)
        bus.subscribe("x", lambda v: v + 1)
        self.assertEqual(bus.emit("x", 10), [20, 11])

    def test_unsubscribe(self):
        bus = EventBus()
        off = bus.subscribe("x", lambda: 1)
        off()
        self.assertEqual(bus.emit("x"), [])

    def test_no_handlers(self):
        self.assertEqual(EventBus().emit("nothing"), [])
