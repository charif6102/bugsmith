# `jptr` is not RFC 6901 compliant

We use `jptr` to read and patch JSON documents with JSON Pointers (RFC 6901).

```python
doc = {"a/b": 1, "m~n": 2, "~1": 3, "list": [10, 20]}
resolve(doc, "/a~1b")     # 1  (ok)
resolve(doc, "/~01")      # KeyError: expected 3 ("~01" means the key "~1")
resolve(doc, "/list/-1")  # 20 (!) negative indexes must be rejected
set_value(doc, "/x", 5)   # KeyError ''
```
and `set_value` modifies the document it was given, which corrupted our cache.

Requirements:
- `resolve(doc, pointer)`: `""` is the whole document. Any other pointer must start with `/`,
  otherwise raise `JsonPointerError`.
- Reference tokens are unescaped per RFC 6901: `~1` -> `/` then `~0` -> `~` (so `~01` is `~1`).
  `escape(token)` does the reverse, and `escape` / `unescape` round-trip for any string.
- On a list, a token must be `0` or a positive integer without leading zeros (`01`, `-1`, `+1`,
  ` 1` are invalid). An invalid or out-of-range index, a missing key, or indexing into a scalar
  raises `JsonPointerError` (a `LookupError` subclass, so callers can catch it).
- `set_value(doc, pointer, value)` returns a **new** document with the value set; the input is never
  modified. The parent must exist. On a dict it adds or replaces the key; on a list the index must be
  in range (replace), or `-` appends. `set_value(doc, "", v)` returns `v`.
