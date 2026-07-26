from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Protocol


MODEL_GATEWAY_RESOURCE = "model_gateway"
DisclosureKind = Literal["sensitive_data_storage"]
DisclosureScope = Literal["per_execution"]


@dataclass(frozen=True)
class PluginExecutionDisclosure:
    disclosure_id: str
    revision: str
    kind: DisclosureKind
    data_categories: tuple[str, ...]
    storage_target: str
    scope: DisclosureScope = "per_execution"


@dataclass(frozen=True)
class PluginModelRequest:
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] | None = None
    tool_choice: str | dict[str, Any] | None = None
    response_format: dict[str, Any] | None = None
    parameters: dict[str, Any] | None = None
    operation_id: str | None = None
    include_raw_exchange: bool = False


@dataclass(frozen=True)
class PluginModelResponse:
    content: str | None
    tool_calls: list[dict[str, Any]]
    finish_reason: str | None
    usage: dict[str, int | None]
    estimated_cost: str | None
    model_profile_id: int
    model_profile_revision: int
    raw_request: dict[str, Any] | None = None
    raw_response: dict[str, Any] | None = None


class PluginModelGateway(Protocol):
    def list_available(self, requesting_user_id: int) -> tuple[dict[str, Any], ...]:
        ...

    def generate(
        self,
        requesting_user_id: int,
        request: PluginModelRequest,
        *,
        model_profile_id: int | None = None,
    ) -> PluginModelResponse:
        ...


class PluginConfigurationStore(Protocol):
    def get_system(self) -> dict[str, Any]:
        ...

    def get_user(self, user_id: int) -> dict[str, Any]:
        ...


class PluginWebUIError(RuntimeError):
    """A user-facing validation error raised by a plugin WebUI action."""


@dataclass(frozen=True)
class PluginContext:
    plugin_id: str
    plugin_version: str
    capabilities: frozenset[str]
    resources: frozenset[str]
    data_dir: Path
    config_dir: Path
    logger: logging.Logger
    models: PluginModelGateway
    configuration: PluginConfigurationStore


class BillWeavePlugin:
    """Stable lifecycle contract for trusted in-process BillWeave plugins."""

    def on_load(self, context: PluginContext) -> None:
        pass

    def on_enable(self) -> None:
        pass

    def on_disable(self) -> None:
        pass

    def on_unload(self) -> None:
        pass

    def get_execution_disclosures(
        self,
        requesting_user_id: int,
        capability: str,
    ) -> tuple[PluginExecutionDisclosure, ...]:
        del requesting_user_id, capability
        return ()

    def get_runtime_metadata(self, requesting_user_id: int) -> dict[str, Any]:
        """Deprecated compatibility hook. New plugins should use typed SDK contracts."""
        del requesting_user_id
        return {}

    def handle_webui_action(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        del action, payload
        raise PluginWebUIError("This plugin does not provide WebUI actions.")


@dataclass(frozen=True)
class CapabilityProvider:
    plugin_id: str
    plugin_version: str
    resources: frozenset[str]
    instance: Any
