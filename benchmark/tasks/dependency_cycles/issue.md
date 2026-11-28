# `resolve()` crashes on real requirement files

`resolve(text)` reads lines like `web: http, json` (package: comma-separated dependencies) and
returns the install order. Three problems with our production manifests:

1. Circular dependencies crash with `RecursionError` instead of a clear error.
2. In a "diamond" (`app: a, b`, `a: core`, `b: core`) the package `core` appears twice in the result.
3. A dependency that has no line of its own (`app: left_pad`) crashes with `KeyError`, and a
   package with no dependencies written as `logger:` also breaks.

Expected:
- each package appears exactly once, and always after all of its dependencies;
- packages that only appear as dependencies are included too;
- when the manifest contains no cycle, the result is deterministic: among packages that can be
  installed next, the alphabetically smallest one goes first (so `resolve("b:\na:\n") == ["a", "b"]`);
- a cycle raises `CycleError`; its `.cycle` attribute lists the packages on the cycle, starting and
  ending with the same package, e.g. `["a", "b", "c", "a"]` (any rotation of it is fine);
- blank lines and `# comments` are ignored;
- it must scale: some manifests have thousands of packages and dependency chains more than
  3000 levels deep, which must not hit Python's recursion limit.
