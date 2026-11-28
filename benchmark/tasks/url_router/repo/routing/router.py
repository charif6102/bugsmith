from typing import Any, Callable

from .patterns import compile_pattern


class Router:
    def __init__(self) -> None:
        self._routes: list[tuple[Any, Callable[..., Any]]] = []

    def add(self, pattern: str, handler: Callable[..., Any]) -> None:
        self._routes.append((compile_pattern(pattern), handler))

    def match(self, path: str):
        for regex, handler in self._routes:
            m = regex.match(path)
            if m:
                return handler, m.groupdict()
        return None
