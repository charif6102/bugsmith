# `latest()` returns 1.9.0 when 1.10.0 exists

```python
>>> latest(["1.9.0", "1.10.0", "1.2.3"])
'1.9.0'                      # expected '1.10.0'
>>> sort_versions(["1.0.0", "1.0.0-alpha"])
['1.0.0', '1.0.0-alpha']     # a pre-release must come BEFORE its release
```

Version ordering must follow Semantic Versioning 2.0.0 (https://semver.org/#spec-item-11):
- major, minor and patch are compared numerically;
- a version with a pre-release (`1.0.0-rc.1`) has lower precedence than the same version without one;
- pre-release identifiers are compared dot by dot: numeric identifiers numerically,
  alphanumeric ones lexically, numeric < alphanumeric, and a shorter list is lower when all
  preceding identifiers are equal. Example of correct ascending order:
  `1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0`
- build metadata (`+build.5`) is ignored for precedence, and a leading `v` is allowed.

`str(parse(x))` should give back the version without the leading `v`.
