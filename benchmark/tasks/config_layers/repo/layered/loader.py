from typing import Any, Mapping

from .env import env_overrides
from .merge import deep_merge


def build_config(*layers_and_environ: Any) -> dict[str, Any]:
    *layers, environ = layers_and_environ
    config: dict[str, Any] = {}
    for layer in layers:
        config = deep_merge(config, layer)
    return deep_merge(config, env_overrides(environ))
