import re

PARAM = re.compile(r"\{(\w+)(?::(\w+))?\}")


def compile_pattern(pattern: str):
    """Turn '/users/{id}' into a compiled regex with named groups."""
    regex = PARAM.sub(lambda m: f"(?P<{m.group(1)}>.+)", pattern)
    return re.compile(regex)
