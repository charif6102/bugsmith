# Production settings leak into the defaults

We build config with `build_config(defaults, file_layer, environ)`. After building the config for
one service, **our `DEFAULTS` dict itself was modified**, so the next service started with the
previous service's database host. Also, settings nested more than one level deep are lost.

```python
DEFAULTS = {"db": {"host": "localhost", "pool": {"min": 1, "max": 5}}}
cfg = build_config(DEFAULTS, {"db": {"pool": {"max": 50}}}, {})
cfg["db"]["pool"]     # expected {"min": 1, "max": 50}, got {"max": 50}
DEFAULTS              # was changed too!
```

Environment overrides are also broken: `APP__DB__MAX_CONN=20` should set `cfg["db"]["max_conn"] = 20`.

Rules:
- `deep_merge(base, override)` returns a **new** dict and never mutates its arguments (not even nested
  dicts or lists inside them); dicts are merged recursively at any depth; any other value in
  `override` (including lists) replaces the base value; an override value of `None` deletes the key.
- `build_config(*layers_and_environ)`: all arguments except the last are dict layers merged in order;
  the last is a mapping of environment variables.
- Only variables starting with `APP__` are used. The rest of the name is split on the **double**
  underscore `__` into lowercase path parts (single underscores stay part of the key).
- Env values are converted: `true`/`false` (any case) -> bool, integers like `20` or `-3` -> int,
  everything else stays a string. Env vars are applied last and win over every layer.
