from dataclasses import dataclass
from functools import total_ordering


@total_ordering
@dataclass(frozen=True)
class Version:
    major: str
    minor: str
    patch: str
    prerelease: str = ""

    def _key(self):
        return (self.major, self.minor, self.patch, self.prerelease)

    def __lt__(self, other: "Version") -> bool:
        return self._key() < other._key()

    def __str__(self) -> str:
        text = f"{self.major}.{self.minor}.{self.patch}"
        if self.prerelease:
            text += f"-{self.prerelease}"
        return text


def parse(text: str) -> Version:
    text = text.strip().lstrip("v")
    core, _, pre = text.partition("-")
    major, minor, patch = core.split(".")
    return Version(major, minor, patch, pre)
