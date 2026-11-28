import re

from .slug import slugify

HEADING = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")


def toc(markdown: str) -> list[tuple[int, str, str]]:
    out = []
    used: set[str] = set()
    fence: str | None = None
    for line in markdown.splitlines():
        if fence:
            if line.strip() and set(line.strip()) == {fence[0]} and len(line.strip()) >= len(fence):
                fence = None
            continue
        f = FENCE.match(line)
        if f:
            fence = f.group(1)
            continue
        m = HEADING.match(line)
        if not m or not m.group(2).strip():
            continue
        level, text = len(m.group(1)), m.group(2).strip()
        base = slugify(text)
        slug, n = base, 0
        while slug in used:
            n += 1
            slug = f"{base}-{n}"
        used.add(slug)
        out.append((level, text, slug))
    return out


def render_toc(markdown: str) -> str:
    entries = toc(markdown)
    if not entries:
        return ""
    base = min(level for level, _, _ in entries)
    return "\n".join(f"{'  ' * (level - base)}- [{text}](#{slug})" for level, text, slug in entries)
