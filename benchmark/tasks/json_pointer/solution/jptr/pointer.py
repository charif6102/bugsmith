import copy
import re
from typing import Any

_INDEX = re.compile(r"^(0|[1-9][0-9]*)$")


class JsonPointerError(LookupError):
    pass


def escape(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


def unescape(token: str) -> str:
    return token.replace("~1", "/").replace("~0", "~")


def parse(pointer: str) -> list[str]:
    if pointer == "":
        return []
    if not pointer.startswith("/"):
        raise JsonPointerError(f"pointer must start with '/': {pointer!r}")
    return [unescape(t) for t in pointer.split("/")[1:]]


def _index(token: str, length: int) -> int:
    if not _INDEX.match(token):
        raise JsonPointerError(f"invalid array index {token!r}")
    i = int(token)
    if i >= length:
        raise JsonPointerError(f"index {i} out of range")
    return i


def _step(cur: Any, token: str) -> Any:
    if isinstance(cur, list):
        return cur[_index(token, len(cur))]
    if isinstance(cur, dict):
        if token not in cur:
            raise JsonPointerError(f"missing key {token!r}")
        return cur[token]
    raise JsonPointerError(f"cannot index into {type(cur).__name__}")


def resolve(doc: Any, pointer: str) -> Any:
    cur = doc
    for token in parse(pointer):
        cur = _step(cur, token)
    return cur


def set_value(doc: Any, pointer: str, value: Any) -> Any:
    tokens = parse(pointer)
    if not tokens:
        return copy.deepcopy(value)
    new = copy.deepcopy(doc)
    parent = new
    for token in tokens[:-1]:
        parent = _step(parent, token)
    last = tokens[-1]
    if isinstance(parent, list):
        if last == "-":
            parent.append(copy.deepcopy(value))
        else:
            parent[_index(last, len(parent))] = copy.deepcopy(value)
    elif isinstance(parent, dict):
        parent[last] = copy.deepcopy(value)
    else:
        raise JsonPointerError(f"cannot set a member of {type(parent).__name__}")
    return new
