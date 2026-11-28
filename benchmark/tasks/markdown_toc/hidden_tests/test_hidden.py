import unittest

from mdtoc import slugify, toc


class TestHidden(unittest.TestCase):
    def test_slug_rules(self):
        self.assertEqual(slugify("Hello, World!"), "hello-world")
        self.assertEqual(slugify("Café au lait"), "café-au-lait")
        self.assertEqual(slugify("Über Größe"), "über-größe")
        self.assertEqual(slugify("snake_case name"), "snake_case-name")
        self.assertEqual(slugify("C++ & Rust"), "c--rust")
        self.assertEqual(slugify("  Padded  "), "padded")
        self.assertEqual(slugify("Version 2.0 (beta)"), "version-20-beta")

    def test_not_headings(self):
        md = "#hashtag\n####### seven\n    # indented code\n# Real\n"
        self.assertEqual([t for _, t, _ in toc(md)], ["Real"])

    def test_closing_hashes(self):
        md = "## Install ##\n## C#\n### Trailing   ###   \n"
        self.assertEqual([t for _, t, _ in toc(md)], ["Install", "C#", "Trailing"])

    def test_fenced_code(self):
        md = "# A\n```bash\n# not a heading\n```\n~~~~\n## nope\n~~~\n## still code\n~~~~\n## B\n"
        self.assertEqual([t for _, t, _ in toc(md)], ["A", "B"])

    def test_indented_heading_and_tabs(self):
        self.assertEqual(toc("   ## Indented\n#\tTabbed\n"), [(2, "Indented", "indented"), (1, "Tabbed", "tabbed")])

    def test_empty_heading_skipped(self):
        self.assertEqual(toc("#\n## \n# X\n"), [(1, "X", "x")])

    def test_duplicates(self):
        slugs = [s for _, _, s in toc("# Intro\n# Intro\n# Intro-1\n# Intro\n")]
        self.assertEqual(slugs, ["intro", "intro-1", "intro-1-1", "intro-2"])
        self.assertEqual(len(slugs), len(set(slugs)))
