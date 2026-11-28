import unittest

from mdtoc import render_toc, slugify, toc


class TestBasic(unittest.TestCase):
    def test_slug(self):
        self.assertEqual(slugify("Getting Started"), "getting-started")

    def test_toc(self):
        md = "# Title\n\nText\n\n## Install\n\n## Usage\n"
        self.assertEqual(toc(md), [(1, "Title", "title"), (2, "Install", "install"), (2, "Usage", "usage")])

    def test_render(self):
        self.assertEqual(render_toc("# A\n## B\n"), "- [A](#a)\n  - [B](#b)")
