import unittest

from scheduling import assign_rooms, free_slots, min_rooms


class TestBasic(unittest.TestCase):
    def test_sorted_back_to_back(self):
        self.assertEqual(min_rooms([(9, 10), (10, 11)]), 1)

    def test_overlap(self):
        self.assertEqual(min_rooms([(1, 5), (2, 6), (3, 7)]), 3)

    def test_assign_simple(self):
        self.assertEqual(assign_rooms([(1, 2), (3, 4)]), [0, 0])

    def test_free_simple(self):
        self.assertEqual(free_slots([(10, 11)], 9, 12), [(9, 10), (11, 12)])
