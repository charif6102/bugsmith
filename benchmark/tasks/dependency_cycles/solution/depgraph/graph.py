import heapq


class CycleError(Exception):
    def __init__(self, cycle: list[str]):
        super().__init__("dependency cycle: " + " -> ".join(cycle))
        self.cycle = cycle


def _find_cycle(graph: dict[str, list[str]]) -> list[str]:
    WHITE, GREY, BLACK = 0, 1, 2
    color = {n: WHITE for n in graph}
    stack: list[str] = []

    def dfs(node: str):
        color[node] = GREY
        stack.append(node)
        for dep in graph[node]:
            if color[dep] == GREY:
                return stack[stack.index(dep):] + [dep]
            if color[dep] == WHITE:
                found = dfs(dep)
                if found:
                    return found
        stack.pop()
        color[node] = BLACK
        return None

    for n in sorted(graph):
        if color[n] == WHITE:
            found = dfs(n)
            if found:
                return found
    return []


def install_order(deps: dict[str, list[str]]) -> list[str]:
    """Return packages so that every package comes after its dependencies (Kahn's algorithm)."""
    graph: dict[str, list[str]] = {}
    for pkg, ds in deps.items():
        graph.setdefault(pkg, [])
        for d in ds:
            if d not in graph[pkg]:
                graph[pkg].append(d)
            graph.setdefault(d, [])
    remaining = {n: len(ds) for n, ds in graph.items()}
    dependents: dict[str, list[str]] = {n: [] for n in graph}
    for n, ds in graph.items():
        for d in ds:
            dependents[d].append(n)
    ready = [n for n, k in remaining.items() if k == 0]
    heapq.heapify(ready)
    order: list[str] = []
    while ready:
        n = heapq.heappop(ready)
        order.append(n)
        for m in dependents[n]:
            remaining[m] -= 1
            if remaining[m] == 0:
                heapq.heappush(ready, m)
    if len(order) != len(graph):
        raise CycleError(_find_cycle(graph))
    return order
