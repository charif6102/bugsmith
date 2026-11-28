# Meeting room planner gives wrong answers

Meetings are half-open intervals `(start, end)`: a meeting from 9 to 10 and one from 10 to 11 can use
the same room. Bugs reported:

```python
min_rooms([(10, 11), (9, 10)])            # 2, expected 1 (works if the list is sorted!)
assign_rooms([(1, 4), (2, 3), (3, 5)])    # rooms come back in sorted order, not input order
free_slots([(9, 12), (10, 11)], 8, 17)    # [(8, 9), (11, 17)] -- 11-12 is busy!
```

Requirements:
- `min_rooms(meetings)`: minimum number of rooms so that no two overlapping meetings share one.
- `assign_rooms(meetings)`: returns a list with the room number (0, 1, 2, ...) of each meeting,
  **in the same order as the input**. Meetings are processed by start time (ties: earlier end first,
  then input position); each meeting gets the **lowest-numbered** room that is free at its start.
  The number of distinct rooms used equals `min_rooms(meetings)`.
- `free_slots(meetings, day_start, day_end)`: sorted list of free `(start, end)` intervals within
  `[day_start, day_end]`. Overlapping, nested and touching meetings are merged; meetings partly or
  fully outside the day are clipped or ignored; every returned slot has positive length.
- Zero-length meetings (`start == end`) need no room in `min_rooms` and block nothing in `free_slots`.
- A meeting with `start > end` raises `ValueError` in all three functions.
