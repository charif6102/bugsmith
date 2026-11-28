import re

from .slug import slugify

HEADING = re.compile(r"(#{1,6})\s*(.+)")


def toc(markdown: str) -> list[tuple[int, str, str]]:
    out = []
    seen: dict[str, int] = {}
    for line in markdown.splitlines():
        m = HEADING.match(line)
        if not m:
            continue
        level, text = len(m.group(1)), m.group(2).strip()
        slug = slugify(text)
        if slug in seen:
            seen[slug] += 1
            slug = f"{slug}-{seen[slug]}"
        else:
            seen[slug] = 0
        out.append((level, text, slug))
    return out


def render_toc(markdown: str) -> str:
    entries = toc(markdown)
    if not entries:
        return ""
    base = min(level for level, _, _ in entries)
    return "\n".join(f"{'  ' * (level - base)}- [{text}](#{slug})" for level, text, slug in entries)
