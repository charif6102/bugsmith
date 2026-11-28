from typing import Any, Callable


class EventBus:
    def __init__(self) -> None:
        self._handlers: dict[str, list[Callable[..., Any]]] = {}

    def subscribe(self, event: str, handler: Callable[..., Any]) -> Callable[[], None]:
        self._handlers.setdefault(event, []).append(handler)
        return lambda: self.unsubscribe(event, handler)

    def unsubscribe(self, event: str, handler: Callable[..., Any]) -> None:
        self._handlers.get(event, []).remove(handler)

    def once(self, event: str, handler: Callable[..., Any]) -> Callable[[], None]:
        def wrapper(*args, **kwargs):
            self.unsubscribe(event, wrapper)
            return handler(*args, **kwargs)
        return self.subscribe(event, wrapper)

    def emit(self, event: str, *args, **kwargs) -> list[Any]:
        results = []
        for handler in self._handlers.get(event, []):
            results.append(handler(*args, **kwargs))
        return results
