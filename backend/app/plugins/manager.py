from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from threading import RLock

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.database import SessionLocal
from backend.app.models.plugin import InstalledPlugin
from backend.app.plugins.capability_registry import validate_capability_provider
from backend.app.plugins.contracts import BillWeavePlugin, CapabilityProvider, PluginContext, PluginWebUIError
from backend.app.plugins.configuration import HostPluginConfigurationStore, clear_ephemeral_configuration
from backend.app.plugins.loader import LoadedPlugin, PluginLoadError, load_plugin, unload_plugin
from backend.app.plugins.manifest import manifest_resources
from backend.app.plugins.model_gateway import HostPluginModelGateway
from billweave_plugin_sdk import MODEL_GATEWAY_RESOURCE


logger = logging.getLogger(__name__)


class PluginLifecycleError(RuntimeError):
    pass


@dataclass(frozen=True)
class PluginRuntime:
    loaded_plugin: LoadedPlugin
    context: PluginContext


class PluginManager:
    def __init__(self) -> None:
        self._runtimes: dict[str, PluginRuntime] = {}
        self._lock = RLock()

    def initialize(self) -> None:
        settings = get_settings()
        for path in (settings.plugins_path, settings.plugin_data_path, settings.plugin_config_path):
            path.mkdir(parents=True, exist_ok=True)

        with self._lock, SessionLocal() as db:
            plugins = db.scalars(
                select(InstalledPlugin).where(InstalledPlugin.is_enabled.is_(True)).order_by(InstalledPlugin.id)
            ).all()
            changed = False
            for plugin in plugins:
                try:
                    self._activate(plugin)
                except Exception as exc:
                    plugin.last_error = self._format_error(exc)
                    plugin.updated_at = datetime.now(UTC)
                    changed = True
                    logger.exception("Failed to activate plugin %s during startup", plugin.plugin_id)
                else:
                    if plugin.last_error is not None:
                        plugin.last_error = None
                        plugin.updated_at = datetime.now(UTC)
                        changed = True
            if changed:
                db.commit()

    def shutdown(self) -> None:
        with self._lock:
            for plugin_id in list(self._runtimes):
                error = self._deactivate(plugin_id)
                if error:
                    logger.error("Plugin %s failed during shutdown: %s", plugin_id, error)

    def enable(self, db: Session, plugin: InstalledPlugin) -> None:
        with self._lock:
            plugin.is_enabled = True
            plugin.updated_at = datetime.now(UTC)
            try:
                self._activate(plugin)
            except Exception as exc:
                plugin.last_error = self._format_error(exc)
                db.commit()
                logger.exception("Failed to enable plugin %s", plugin.plugin_id)
                raise PluginLifecycleError(plugin.last_error) from exc
            plugin.last_error = None
            db.commit()

    def disable(self, db: Session, plugin: InstalledPlugin) -> None:
        with self._lock:
            error = self._deactivate(plugin.plugin_id)
            plugin.is_enabled = False
            plugin.last_error = error
            plugin.updated_at = datetime.now(UTC)
            db.commit()
            if error:
                logger.error("Plugin %s reported an error while disabling: %s", plugin.plugin_id, error)

    def unload_for_uninstall(self, plugin_id: str) -> str | None:
        with self._lock:
            return self._deactivate(plugin_id)

    def load_after_upgrade(self, plugin: InstalledPlugin) -> None:
        with self._lock:
            self._activate(plugin)

    def is_loaded(self, plugin_id: str) -> bool:
        with self._lock:
            return plugin_id in self._runtimes

    def execute_webui_action(self, plugin_id: str, action: str, payload: dict) -> dict:
        with self._lock:
            runtime = self._runtimes.get(plugin_id)
            if runtime is None:
                raise PluginLifecycleError("Plugin is not enabled or loaded.")
            result = runtime.loaded_plugin.instance.handle_webui_action(action, payload)
            if not isinstance(result, dict):
                raise PluginWebUIError("WebUI actions must return a JSON object.")
            return result

    def get_capability_providers(self, capability: str) -> tuple[BillWeavePlugin, ...]:
        """Return enabled plugin instances that declared a capability in their manifest."""
        return tuple(provider.instance for provider in self.get_capability_provider_records(capability))

    def get_capability_provider_records(self, capability: str) -> tuple[CapabilityProvider, ...]:
        """Return enabled providers together with stable plugin identity metadata."""
        with self._lock:
            return tuple(
                sorted(
                    (
                        CapabilityProvider(
                            plugin_id=runtime.context.plugin_id,
                            plugin_version=runtime.context.plugin_version,
                            resources=runtime.context.resources,
                            instance=runtime.loaded_plugin.instance,
                        )
                        for runtime in self._runtimes.values()
                        if capability in runtime.context.capabilities
                    ),
                    key=lambda provider: provider.plugin_id,
                )
            )

    def get_runtime_capabilities(self) -> dict[str, tuple[CapabilityProvider, ...]]:
        """Return every capability currently provided by enabled, loaded plugins."""
        with self._lock:
            capabilities = {
                capability
                for runtime in self._runtimes.values()
                for capability in runtime.context.capabilities
            }
        return {
            capability: self.get_capability_provider_records(capability)
            for capability in sorted(capabilities)
        }

    def _activate(self, plugin: InstalledPlugin) -> None:
        if plugin.plugin_id in self._runtimes:
            return

        settings = get_settings()
        plugin_root = settings.plugins_path / plugin.plugin_id
        data_dir = settings.plugin_data_path / plugin.plugin_id
        config_dir = settings.plugin_config_path / plugin.plugin_id
        data_dir.mkdir(parents=True, exist_ok=True)
        config_dir.mkdir(parents=True, exist_ok=True)
        resources = manifest_resources(plugin.manifest_json)
        context = PluginContext(
            plugin_id=plugin.plugin_id,
            plugin_version=plugin.version,
            capabilities=frozenset(plugin.capabilities or []),
            resources=resources,
            data_dir=data_dir,
            config_dir=config_dir,
            logger=logging.getLogger(f"billweave.plugin.{plugin.plugin_id}"),
            models=HostPluginModelGateway(
                plugin.plugin_id,
                resource_enabled=MODEL_GATEWAY_RESOURCE in resources,
            ),
            configuration=HostPluginConfigurationStore(config_dir),
        )
        loaded = load_plugin(
            plugin_root,
            plugin.entrypoint,
            extra_search_paths=_plugin_environment_paths(data_dir),
        )
        try:
            validate_capability_provider(context.capabilities, loaded.instance)
            loaded.instance.on_load(context)
            loaded.instance.on_enable()
        except Exception:
            try:
                loaded.instance.on_unload()
            except Exception:
                logger.exception("Plugin %s also failed while rolling back its load", plugin.plugin_id)
            unload_plugin(loaded)
            raise
        self._runtimes[plugin.plugin_id] = PluginRuntime(loaded_plugin=loaded, context=context)

    def _deactivate(self, plugin_id: str) -> str | None:
        runtime = self._runtimes.pop(plugin_id, None)
        if runtime is None:
            return None

        errors: list[str] = []
        try:
            runtime.loaded_plugin.instance.on_disable()
        except Exception as exc:
            errors.append(f"on_disable: {self._format_error(exc)}")
        try:
            runtime.loaded_plugin.instance.on_unload()
        except Exception as exc:
            errors.append(f"on_unload: {self._format_error(exc)}")
        unload_plugin(runtime.loaded_plugin)
        clear_ephemeral_configuration(runtime.context.config_dir)
        return "; ".join(errors) or None

    @staticmethod
    def _format_error(error: Exception) -> str:
        if isinstance(error, PluginLoadError):
            return str(error)
        return f"{type(error).__name__}: {error}"


plugin_manager = PluginManager()


def _plugin_environment_paths(data_dir) -> tuple:
    environment_root = data_dir / "runtime_env"
    if not environment_root.exists():
        return ()
    candidates = sorted((environment_root / "lib").glob("python*/site-packages"))
    windows_site = environment_root / "Lib" / "site-packages"
    if windows_site.is_dir():
        candidates.append(windows_site)
    return tuple(path for path in candidates if path.is_dir())


def initialize_plugins() -> None:
    plugin_manager.initialize()


def shutdown_plugins() -> None:
    plugin_manager.shutdown()
