"""A tiny CSV parser."""


def parse(text: str, delimiter: str = ",") -> list[list[str]]:
    rows: list[list[str]] = []
    row: list[str] = []
    buf: list[str] = []
    in_quotes = False
    field_started = False  # current row has content (even an empty field)
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if in_quotes:
            if ch == '"':
                if i + 1 < n and text[i + 1] == '"':
                    buf.append('"')
                    i += 1
                else:
                    in_quotes = False
            else:
                buf.append(ch)
        elif ch == '"':
            in_quotes = True
            field_started = True
        elif ch == delimiter:
            row.append("".join(buf))
            buf = []
            field_started = True
        elif ch in "\r\n":
            if ch == "\r" and i + 1 < n and text[i + 1] == "\n":
                i += 1
            if field_started or buf:
                row.append("".join(buf))
                rows.append(row)
            row, buf, field_started = [], [], False
        else:
            buf.append(ch)
            field_started = True
        i += 1
    if in_quotes:
        raise ValueError("unterminated quoted field")
    if field_started or buf:
        row.append("".join(buf))
        rows.append(row)
    return rows


def parse_line(line: str, delimiter: str = ",") -> list[str]:
    rows = parse(line, delimiter)
    return rows[0] if rows else []
