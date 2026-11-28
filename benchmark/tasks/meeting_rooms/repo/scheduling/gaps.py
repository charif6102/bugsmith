def merge(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for start, end in sorted(intervals):
        if out and start < out[-1][1]:
            out[-1] = (out[-1][0], end)
        else:
            out.append((start, end))
    return out


def free_slots(meetings: list[tuple[int, int]], day_start: int, day_end: int) -> list[tuple[int, int]]:
    slots = []
    cur = day_start
    for start, end in merge(meetings):
        if start > cur:
            slots.append((cur, start))
        cur = end
    if cur < day_end:
        slots.append((cur, day_end))
    return slots
