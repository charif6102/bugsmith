import unittest

from eventbus import EventBus


class TestHidden(unittest.TestCase):
    def test_once_does_not_skip_next(self):
        bus, calls = EventBus(), []
        bus.once("s", lambda: calls.append("A"))
        bus.subscribe("s", lambda: calls.append("B"))
        bus.subscribe("s", lambda: calls.append("C"))
        bus.emit("s")
        bus.emit("s")
        self.assertEqual(calls, ["A", "B", "C", "B", "C"])

    def test_once_returns_result(self):
        bus = EventBus()
        bus.once("s", lambda: 42)
        self.assertEqual(bus.emit("s"), [42])
        self.assertEqual(bus.emit("s"), [])

    def test_self_unsubscribe(self):
        bus, calls = EventBus(), []
        holder = {}

        def a():
            calls.append("A")
            holder["off"]()
        holder["off"] = bus.subscribe("s", a)
        bus.subscribe("s", lambda: calls.append("B"))
        bus.emit("s")
        bus.emit("s")
        self.assertEqual(calls, ["A", "B", "B"])

    def test_removed_during_emit_not_called(self):
        bus, calls = EventBus(), []
        holder = {}
        bus.subscribe("s", lambda: holder["off_b"]())
        holder["off_b"] = bus.subscribe("s", lambda: calls.append("B"))
        bus.emit("s")
        self.assertEqual(calls, [])

    def test_added_during_emit_runs_next_time(self):
        bus, calls = EventBus(), []

        def adder():
            calls.append("adder")
            bus.subscribe("s", lambda: calls.append("new"))
        bus.once("s", adder)
        bus.emit("s")
        self.assertEqual(calls, ["adder"])
        bus.emit("s")
        self.assertEqual(calls, ["adder", "new"])

    def test_double_unsubscribe_is_noop(self):
        bus = EventBus()
        off = bus.subscribe("s", lambda: None)
        off()
        off()
        bus.unsubscribe("s", print)
        bus.unsubscribe("never", print)
