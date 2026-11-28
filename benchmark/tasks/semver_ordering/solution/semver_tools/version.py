from dataclasses import dataclass, field
from functools import total_ordering


def _pre_key(pre: str):
    if not pre:
        return (1,)  # a release sorts after any pre-release
    parts = []
    for ident in pre.split("."):
        if ident.isdigit():
            parts.append((0, int(ident), ""))
        else:
            parts.append((1, 0, ident))
    return (0, tuple(parts))


@total_ordering
@dataclass(frozen=True)
class Version:
    major: int
    minor: int
    patch: int
    prerelease: str = ""
    build: str = field(default="", compare=False)

    def _key(self):
        return (self.major, self.minor, self.patch, _pre_key(self.prerelease))

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Version):
            return NotImplemented
        return self._key() == other._key()

    def __hash__(self) -> int:
        return hash(self._key())

    def __lt__(self, other: "Version") -> bool:
        return self._key() < other._key()

    def __str__(self) -> str:
        text = f"{self.major}.{self.minor}.{self.patch}"
        if self.prerelease:
            text += f"-{self.prerelease}"
        if self.build:
            text += f"+{self.build}"
        return text


def parse(text: str) -> Version:
    text = text.strip()
    if text.startswith("v"):
        text = text[1:]
    text, _, build = text.partition("+")
    core, _, pre = text.partition("-")
    major, minor, patch = (int(x) for x in core.split("."))
    return Version(major, minor, patch, pre, build)
