import heapq


def check(meetings) -> None:
    for s, e in meetings:
        if s > e:
            raise ValueError(f"meeting starts after it ends: {(s, e)}")


def min_rooms(meetings: list[tuple[int, int]]) -> int:
    check(meetings)
    events = []
    for start, end in meetings:
        if start == end:
            continue
        events.append((start, 1))
        events.append((end, -1))
    events.sort()  # at equal times, ends (-1) sort before starts (+1)
    rooms = best = 0
    for _, delta in events:
        rooms += delta
        best = max(best, rooms)
    return best


def assign_rooms(meetings: list[tuple[int, int]]) -> list[int]:
    check(meetings)
    order = sorted(range(len(meetings)), key=lambda i: (meetings[i][0], meetings[i][1], i))
    busy: list[tuple[int, int]] = []  # (end, room)
    free: list[int] = []              # released room numbers
    next_room = 0
    result = [0] * len(meetings)
    for i in order:
        start, end = meetings[i]
        while busy and busy[0][0] <= start:
            heapq.heappush(free, heapq.heappop(busy)[1])
        if free:
            room = heapq.heappop(free)
        else:
            room = next_room
            next_room += 1
        heapq.heappush(busy, (end, room))
        result[i] = room
    return result
