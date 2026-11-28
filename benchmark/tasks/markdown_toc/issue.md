# Generated table of contents links to the wrong anchors

`mdtoc.toc(markdown)` returns `(level, text, slug)` for each heading so we can build a TOC whose
links match GitHub's heading anchors. Problems:

- Code inside fenced blocks is treated as headings (a `# comment` in a ```` ```bash ```` block shows up).
- `#hashtag` lines and `####### seven hashes` are treated as headings; they are not headings.
- `## Install ##` gives text `Install ##` instead of `Install`.
- `Café` becomes `caf`, and `snake_case` loses its underscore.
- With headings `Intro`, `Intro`, `Intro-1` the slugs are `intro`, `intro-1`, `intro-1` (duplicate anchor!).

Rules:
- An ATX heading is up to 3 spaces of indentation, 1–6 `#`, then at least one space or tab, then the
  text. An optional closing sequence of `#` preceded by a space is removed (`## C#` keeps `C#`).
  Headings with empty text are skipped.
- Lines inside fenced code blocks are ignored. A fence opens with a line starting (after up to 3
  spaces) with ```` ``` ```` or `~~~` (3 or more), and closes with a line made of the same character
  repeated at least as many times.
- `slugify(text)`: lowercase; remove every character that is not a letter, digit, space, `-` or `_`
  (letters and digits include Unicode ones such as `é` or `ü`); then replace each space with `-`.
  Leading/trailing whitespace is removed first.
- Duplicate slugs: if a slug is already used, append `-1`, `-2`, … using the smallest number that
  gives a slug not used yet in the document.
