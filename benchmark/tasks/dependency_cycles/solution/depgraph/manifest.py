from .graph import install_order


def parse_manifest(text: str) -> dict[str, list[str]]:
    deps: dict[str, list[str]] = {}
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        name, _, rest = line.partition(":")
        deps[name.strip()] = [d.strip() for d in rest.split(",") if d.strip()]
    return deps


def resolve(text: str) -> list[str]:
    return install_order(parse_manifest(text))
