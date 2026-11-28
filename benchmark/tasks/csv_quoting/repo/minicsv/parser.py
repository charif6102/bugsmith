"""A tiny CSV parser."""


def parse_line(line: str, delimiter: str = ",") -> list[str]:
    fields = []
    buf = ""
    in_quotes = False
    for ch in line:
        if ch == '"':
            in_quotes = not in_quotes
        elif ch == delimiter and not in_quotes:
            fields.append(buf)
            buf = ""
        else:
            buf += ch
    if buf:
        fields.append(buf)
    return fields


def parse(text: str, delimiter: str = ",") -> list[list[str]]:
    return [parse_line(line, delimiter) for line in text.split("\n") if line]
