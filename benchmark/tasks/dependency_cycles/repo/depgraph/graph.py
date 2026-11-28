class CycleError(Exception):
    def __init__(self, cycle: list[str]):
        super().__init__("dependency cycle: " + " -> ".join(cycle))
        self.cycle = cycle


def install_order(deps: dict[str, list[str]]) -> list[str]:
    """Return packages so that every package comes after its dependencies."""
    order: list[str] = []

    def visit(node: str) -> None:
        for dep in deps[node]:
            visit(dep)
        order.append(node)

    for pkg in sorted(deps):
        visit(pkg)
    return order
