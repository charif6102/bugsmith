from .rooms import check


def merge(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    check(intervals)
    out: list[tuple[int, int]] = []
    for start, end in sorted(i for i in intervals if i[0] < i[1]):
        if out and start <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], end))
        else:
            out.append((start, end))
    return out


def free_slots(meetings: list[tuple[int, int]], day_start: int, day_end: int) -> list[tuple[int, int]]:
    slots = []
    cur = day_start
    for start, end in merge(meetings):
        start, end = max(start, day_start), min(end, day_end)
        if start >= end:
            continue
        if start > cur:
            slots.append((cur, start))
        cur = max(cur, end)
    if cur < day_end:
        slots.append((cur, day_end))
    return slots
