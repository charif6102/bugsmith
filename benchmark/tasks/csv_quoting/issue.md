# minicsv does not follow RFC 4180 quoting

Our CSV reader mangles real-world exports:

```python
>>> parse('name,quote\n"Smith, J","He said ""hi"""\n')
[['name', 'quote'], ['Smith, J', 'He said hi']]        # quotes inside were lost
>>> parse('a,b,\n')
[['a', 'b']]                                          # trailing empty field lost
>>> parse('id,notes\n1,"line one\nline two"\n')
# the multi-line note is split into two broken rows
```

`parse(text, delimiter=",")` must return a list of rows (lists of strings) and:
- support quoted fields containing the delimiter, newlines, and escaped quotes (`""` -> `"`);
- keep empty fields, including a trailing one (`a,b,` -> `['a', 'b', '']`);
- accept both `\n` and `\r\n` line endings; a final newline does not create an extra row;
- skip completely empty lines;
- raise `ValueError` if a quoted field is never closed.

`parse_line` is used by other code and must keep working for a single line.
