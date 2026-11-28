import re

PARAM = re.compile(r"^\{(\w+)(?::(\w+))?\}$")
CONVERTERS = {None: (r"[^/]+", str), "int": (r"[0-9]+", int)}


def compile_pattern(pattern: str):
    """Return (regex, converters, static_segment_count) for a route pattern."""
    parts, converters, static = [], {}, 0
    for seg in pattern.strip("/").split("/") if pattern.strip("/") else []:
        m = PARAM.match(seg)
        if m:
            name, conv = m.group(1), m.group(2)
            if conv not in CONVERTERS:
                raise ValueError(f"unknown converter {conv!r}")
            rx, fn = CONVERTERS[conv]
            parts.append(f"(?P<{name}>{rx})")
            converters[name] = fn
        else:
            parts.append(re.escape(seg))
            static += 1
    regex = re.compile("/" + "/".join(parts))
    return regex, converters, static
