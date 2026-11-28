# Handlers are silently skipped after a `once()` handler runs

```python
bus = EventBus()
calls = []
bus.once("save", lambda: calls.append("A"))
bus.subscribe("save", lambda: calls.append("B"))
bus.emit("save")
print(calls)   # ['A']  -- B never ran!
```

The same thing happens when a handler unsubscribes itself while an event is being emitted.

Expected:
- every handler subscribed when `emit` starts is called exactly once for that emit, in subscription order,
  even if handlers subscribe or unsubscribe during the emit;
- a handler added during an emit is only called from the next emit on;
- a handler removed during an emit (by an earlier handler) is not called;
- `once` handlers run a single time;
- unsubscribing twice, or unsubscribing a handler that was never subscribed, is a no-op (no exception).
