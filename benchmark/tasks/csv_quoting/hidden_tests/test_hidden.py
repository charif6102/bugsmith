import unittest

from minicsv import parse, parse_line


class TestHidden(unittest.TestCase):
    def test_escaped_quotes(self):
        rows = parse('name,quote\n"Smith, J","He said ""hi"""\n')
        self.assertEqual(rows, [["name", "quote"], ["Smith, J", 'He said "hi"']])

    def test_trailing_empty_field(self):
        self.assertEqual(parse("a,b,\n"), [["a", "b", ""]])
        self.assertEqual(parse_line("a,,c"), ["a", "", "c"])
        self.assertEqual(parse_line(',,'), ["", "", ""])

    def test_quoted_empty(self):
        self.assertEqual(parse_line('"",x'), ["", "x"])

    def test_multiline_field(self):
        rows = parse('id,notes\n1,"line one\nline two"\n2,ok\n')
        self.assertEqual(rows, [["id", "notes"], ["1", "line one\nline two"], ["2", "ok"]])

    def test_crlf(self):
        self.assertEqual(parse("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]])
        self.assertEqual(parse('a,"x\r\ny"\r\n'), [["a", "x\r\ny"]])

    def test_no_final_newline_and_blank_lines(self):
        self.assertEqual(parse("a,b\n\n1,2"), [["a", "b"], ["1", "2"]])

    def test_unterminated_quote(self):
        with self.assertRaises(ValueError):
            parse('a,"oops\n')

    def test_tab_delimiter(self):
        self.assertEqual(parse('a\t"b\tc"\n', delimiter="\t"), [["a", "b\tc"]])
