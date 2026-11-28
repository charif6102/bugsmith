# Router sends requests to the wrong handler

Our tiny web framework's `Router` has several routing bugs:

```python
r = Router()
r.add("/users/{id}", show_user)
r.add("/users/me", show_me)
r.match("/users/me")            # -> show_user with {"id": "me"}; expected show_me
r.match("/users/5/posts")       # -> show_user with {"id": "5/posts"}; expected None
r.add("/files/report.pdf", report)
r.match("/files/reportXpdf")    # -> report (!); "." must be literal
```

Rules for `Router.add(pattern, handler)` / `Router.match(path) -> (handler, params) | None`:
- A pattern is a path of `/`-separated segments. A segment is either static text (matched literally,
  every character including `.`, `+`, `(` is literal) or a parameter `{name}` / `{name:int}`.
- `{name}` matches exactly one non-empty segment (never a `/`). `{name:int}` matches one segment
  made only of digits and the value is converted to `int`. Unknown converters raise `ValueError` in `add`.
- The whole path must match (no prefix matches).
- One trailing slash in the request path is ignored (`/users/5/` matches `/users/{id}`), but
  `/` itself still only matches the pattern `/`.
- Parameter values are percent-decoded (`/files/hello%20world` -> `"hello world"`).
- If several routes match, the one with the most **static** segments wins; on a tie, the route
  that was added first wins.
