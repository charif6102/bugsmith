import heapq


def min_rooms(meetings: list[tuple[int, int]]) -> int:
    events = []
    for start, end in meetings:
        events.append((start, 1))
        events.append((end, -1))
    events.sort(key=lambda e: e[0])
    rooms = best = 0
    for _, delta in events:
        rooms += delta
        best = max(best, rooms)
    return best


def assign_rooms(meetings: list[tuple[int, int]]) -> list[int]:
    heap: list[tuple[int, int]] = []  # (end, room)
    result = []
    next_room = 0
    for start, end in sorted(meetings):
        if heap and heap[0][0] <= start:
            _, room = heapq.heappop(heap)
        else:
            room = next_room
            next_room += 1
        heapq.heappush(heap, (end, room))
        result.append(room)
    return result
