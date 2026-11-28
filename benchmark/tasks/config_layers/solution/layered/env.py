import re
from typing import Any, Mapping

PREFIX = "APP__"
_INT = re.compile(r"^[+-]?\d+$")


def _convert(raw: str) -> Any:
    low = raw.strip().lower()
    if low == "true":
        return True
    if low == "false":
        return False
    if _INT.match(raw.strip()):
        return int(raw.strip())
    return raw


def env_overrides(environ: Mapping[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, raw in environ.items():
        if not name.startswith(PREFIX):
            continue
        path = [p for p in name[len(PREFIX):].lower().split("__") if p]
        if not path:
            continue
        node = out
        for part in path[:-1]:
            nxt = node.get(part)
            if not isinstance(nxt, dict):
                nxt = node[part] = {}
            node = nxt
        node[path[-1]] = _convert(raw)
    return out
