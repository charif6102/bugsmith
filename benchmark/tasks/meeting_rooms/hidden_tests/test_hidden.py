import random
import unittest

from scheduling import assign_rooms, free_slots, merge, min_rooms


def brute_min_rooms(meetings):
    times = sorted({t for m in meetings for t in m})
    return max([sum(1 for s, e in meetings if s <= t < e) for t in times] or [0])


class TestHidden(unittest.TestCase):
    def test_unsorted_back_to_back(self):
        self.assertEqual(min_rooms([(10, 11), (9, 10)]), 1)

    def test_zero_length_and_invalid(self):
        self.assertEqual(min_rooms([(5, 5), (5, 5)]), 0)
        with self.assertRaises(ValueError):
            min_rooms([(3, 2)])
        with self.assertRaises(ValueError):
            assign_rooms([(3, 2)])
        with self.assertRaises(ValueError):
            free_slots([(3, 2)], 0, 10)

    def test_random_against_brute_force(self):
        rng = random.Random(7)
        for _ in range(300):
            ms = []
            for _ in range(rng.randint(0, 12)):
                s = rng.randint(0, 20)
                ms.append((s, s + rng.randint(1, 6)))
            self.assertEqual(min_rooms(ms), brute_min_rooms(ms), ms)
            rooms = assign_rooms(ms)
            self.assertEqual(len(rooms), len(ms))
            self.assertEqual(len(set(rooms)), min_rooms(ms), (ms, rooms))
            for i in range(len(ms)):
                for j in range(i + 1, len(ms)):
                    (a, b), (c, d) = ms[i], ms[j]
                    if rooms[i] == rooms[j]:
                        self.assertTrue(b <= c or d <= a, (ms[i], ms[j]))

    def test_assign_input_order_and_lowest_room(self):
        self.assertEqual(assign_rooms([(3, 5), (1, 4), (2, 3)]), [1, 0, 1])
        # room 1 frees at 3, room 0 at 4: the meeting at 4 must take room 0 (lowest free)
        self.assertEqual(assign_rooms([(0, 4), (1, 3), (4, 6)]), [0, 1, 0])
        self.assertEqual(assign_rooms([(0, 10), (1, 3), (2, 4), (5, 6)]), [0, 1, 2, 1])

    def test_free_nested(self):
        self.assertEqual(free_slots([(9, 12), (10, 11)], 8, 17), [(8, 9), (12, 17)])

    def test_free_touching_and_clipping(self):
        self.assertEqual(free_slots([(9, 10), (10, 11)], 8, 12), [(8, 9), (11, 12)])
        self.assertEqual(free_slots([(6, 9), (16, 20)], 8, 17), [(9, 16)])
        self.assertEqual(free_slots([(18, 19), (1, 2)], 8, 17), [(8, 17)])
        self.assertEqual(free_slots([(0, 24)], 8, 17), [])
        self.assertEqual(free_slots([], 8, 17), [(8, 17)])
        self.assertEqual(free_slots([(12, 12)], 8, 17), [(8, 17)])

    def test_merge(self):
        self.assertEqual(merge([(5, 8), (1, 3), (2, 4), (4, 5)]), [(1, 8)])
