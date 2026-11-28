from typing import Any, Callable
from urllib.parse import unquote

from .patterns import compile_pattern


class Router:
    def __init__(self) -> None:
        self._routes: list[tuple[int, int, Any, dict, Callable[..., Any]]] = []

    def add(self, pattern: str, handler: Callable[..., Any]) -> None:
        regex, converters, static = compile_pattern(pattern)
        self._routes.append((static, len(self._routes), regex, converters, handler))

    def match(self, path: str):
        if len(path) > 1 and path.endswith("/"):
            path = path[:-1]
        best = None
        for static, order, regex, converters, handler in self._routes:
            m = regex.fullmatch(path)
            if not m:
                continue
            if best is None or static > best[0]:
                params = {k: converters[k](unquote(v)) for k, v in m.groupdict().items()}
                best = (static, handler, params)
        return None if best is None else (best[1], best[2])
