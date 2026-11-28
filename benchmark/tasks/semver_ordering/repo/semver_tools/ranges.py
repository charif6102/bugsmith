from .version import parse


def latest(versions: list[str], include_prerelease: bool = False) -> str | None:
    parsed = [parse(v) for v in versions]
    if not include_prerelease:
        parsed = [v for v in parsed if not v.prerelease]
    return str(max(parsed)) if parsed else None


def sort_versions(versions: list[str]) -> list[str]:
    return [str(v) for v in sorted(parse(v) for v in versions)]
