from __future__ import annotations

import json
from pathlib import Path
from threading import RLock
from typing import Any


_ephemeral_values: dict[str, dict[str, Any]] = {}
_ephemeral_lock = RLock()


class HostPluginConfigurationStore:
    def __init__(self, config_dir: Path) -> None:
        self._config_dir = config_dir

    def get_system(self) -> dict[str, Any]:
        path = self._config_dir / "config.json"
        return {**_read_json_object(path), **get_ephemeral_configuration(path)}

    def get_user(self, user_id: int) -> dict[str, Any]:
        path = self._config_dir / "users" / f"{user_id}.json"
        return {**_read_json_object(path), **get_ephemeral_configuration(path)}


def get_ephemeral_configuration(path: Path) -> dict[str, Any]:
    with _ephemeral_lock:
        return dict(_ephemeral_values.get(str(path.resolve()), {}))


def set_ephemeral_configuration(path: Path, values: dict[str, Any]) -> None:
    key = str(path.resolve())
    with _ephemeral_lock:
        if values:
            _ephemeral_values[key] = dict(values)
        else:
            _ephemeral_values.pop(key, None)


def clear_ephemeral_configuration(root: Path) -> None:
    resolved_root = root.resolve()
    with _ephemeral_lock:
        for key in list(_ephemeral_values):
            try:
                Path(key).relative_to(resolved_root)
            except ValueError:
                continue
            _ephemeral_values.pop(key, None)


def _read_json_object(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return {}
    return payload if isinstance(payload, dict) else {}
