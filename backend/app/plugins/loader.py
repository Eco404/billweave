from __future__ import annotations

import importlib
import sys
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType

from backend.app.plugins.contracts import BillWeavePlugin


class PluginLoadError(RuntimeError):
    pass


@dataclass(frozen=True)
class LoadedPlugin:
    instance: BillWeavePlugin
    module_names: tuple[str, ...]


def validate_entrypoint_source(plugin_root: Path, entrypoint: str) -> None:
    module_name, _attribute_name = entrypoint.split(":", 1)
    module_path = plugin_root.joinpath(*module_name.split("."))
    if not module_path.with_suffix(".py").is_file() and not (module_path / "__init__.py").is_file():
        raise PluginLoadError(f"Entrypoint module {module_name!r} does not exist in the plugin package.")


def load_plugin(plugin_root: Path, entrypoint: str) -> LoadedPlugin:
    resolved_root = plugin_root.resolve()
    validate_entrypoint_source(resolved_root, entrypoint)
    module_name, attribute_name = entrypoint.split(":", 1)
    _reject_module_conflicts(resolved_root, module_name)
    _remove_modules_from_root(resolved_root)

    original_path = list(sys.path)
    importlib.invalidate_caches()
    try:
        sys.path.insert(0, str(resolved_root))
        module = importlib.import_module(module_name)
        if not _module_is_within(module, resolved_root):
            raise PluginLoadError(f"Entrypoint module {module_name!r} was loaded from outside the plugin directory.")
        plugin_type = getattr(module, attribute_name, None)
        if not isinstance(plugin_type, type) or not issubclass(plugin_type, BillWeavePlugin):
            raise PluginLoadError(
                f"Entrypoint {entrypoint!r} must reference a BillWeavePlugin subclass."
            )
        instance = plugin_type()
        module_names = tuple(
            sorted(
                (name for name, item in sys.modules.items() if _module_is_within(item, resolved_root)),
                key=lambda item: (item.count("."), item),
                reverse=True,
            )
        )
        return LoadedPlugin(instance=instance, module_names=module_names)
    except PluginLoadError:
        _remove_modules_from_root(resolved_root)
        raise
    except Exception as exc:
        _remove_modules_from_root(resolved_root)
        raise PluginLoadError(f"Failed to import plugin entrypoint {entrypoint!r}: {exc}") from exc
    finally:
        sys.path[:] = original_path


def unload_plugin(loaded_plugin: LoadedPlugin) -> None:
    for module_name in loaded_plugin.module_names:
        sys.modules.pop(module_name, None)
    importlib.invalidate_caches()


def _reject_module_conflicts(plugin_root: Path, module_name: str) -> None:
    segments = module_name.split(".")
    for index in range(1, len(segments) + 1):
        prefix = ".".join(segments[:index])
        existing_module = sys.modules.get(prefix)
        if existing_module is not None and not _module_is_within(existing_module, plugin_root):
            raise PluginLoadError(f"Plugin module {prefix!r} conflicts with an already loaded module.")


def _remove_modules_from_root(plugin_root: Path) -> None:
    names = [name for name, module in sys.modules.items() if _module_is_within(module, plugin_root)]
    for name in sorted(names, key=lambda item: (item.count("."), item), reverse=True):
        sys.modules.pop(name, None)


def _module_is_within(module: ModuleType | object | None, root: Path) -> bool:
    file_name = getattr(module, "__file__", None)
    if not isinstance(file_name, str):
        return False
    try:
        Path(file_name).resolve().relative_to(root)
    except (OSError, ValueError):
        return False
    return True
