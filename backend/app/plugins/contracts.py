from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class PluginContext:
    plugin_id: str
    plugin_version: str
    capabilities: frozenset[str]
    data_dir: Path
    config_dir: Path
    logger: logging.Logger


class BillWeavePlugin:
    """Base lifecycle contract for trusted in-process plugins."""

    def on_load(self, context: PluginContext) -> None:
        pass

    def on_enable(self) -> None:
        pass

    def on_disable(self) -> None:
        pass

    def on_unload(self) -> None:
        pass


@dataclass(frozen=True)
class CapabilityProvider:
    plugin_id: str
    plugin_version: str
    instance: Any
