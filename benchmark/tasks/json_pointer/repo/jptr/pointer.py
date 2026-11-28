from typing import Any


class JsonPointerError(LookupError):
    pass


def escape(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


def unescape(token: str) -> str:
    return token.replace("~0", "~").replace("~1", "/")


def parse(pointer: str) -> list[str]:
    if pointer == "":
        return []
    return [unescape(t) for t in pointer.split("/")[1:]]


def resolve(doc: Any, pointer: str) -> Any:
    cur = doc
    for token in parse(pointer):
        if isinstance(cur, list):
            cur = cur[int(token)]
        else:
            cur = cur[token]
    return cur


def set_value(doc: Any, pointer: str, value: Any) -> Any:
    tokens = parse(pointer)
    if not tokens:
        return value
    parent = resolve(doc, "/" + "/".join(tokens[:-1]))
    last = tokens[-1]
    if isinstance(parent, list):
        if last == "-":
            parent.append(value)
        else:
            parent[int(last)] = value
    else:
        parent[last] = value
    return doc
