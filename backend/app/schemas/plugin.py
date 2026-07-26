from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from backend.app.schemas.common import APIModel


class InstalledPluginRead(APIModel):
    id: int
    plugin_id: str
    name: str
    version: str
    description: str | None = None
    author: str | None = None
    homepage: str | None = None
    billweave_version: str
    plugin_api_version: str
    capabilities: list[str]
    resources: list[str]
    is_enabled: bool
    is_loaded: bool
    runtime_state: Literal["disabled", "enabled", "error"]
    last_error: str | None = None
    installed_at: datetime
    updated_at: datetime
    has_system_config: bool = False
    has_user_config: bool = False
    has_webui: bool = False
    install_action: Literal["installed", "upgraded"] | None = None


class PluginConfigurationRead(APIModel):
    plugin_id: str
    scope: Literal["system", "user"]
    schema: dict[str, Any]
    values: dict[str, Any]


class PluginConfigurationUpdate(APIModel):
    values: dict[str, Any]


class PluginWebUIActionRequest(APIModel):
    payload: dict[str, Any] = Field(default_factory=dict)


class PluginWebUIActionResponse(APIModel):
    data: dict[str, Any]


class RuntimeExecutionDisclosureRead(APIModel):
    disclosure_id: str
    revision: str
    kind: str
    data_categories: list[str]
    storage_target: str
    scope: str


class RuntimeCapabilityProviderRead(APIModel):
    plugin_id: str
    name: str
    version: str
    resources: list[str] = Field(default_factory=list)
    has_user_config: bool = False
    execution_disclosures: list[RuntimeExecutionDisclosureRead] = Field(default_factory=list)


class RuntimeCapabilityRead(APIModel):
    capability: str
    providers: list[RuntimeCapabilityProviderRead]


class RuntimeCapabilitiesRead(APIModel):
    capabilities: list[RuntimeCapabilityRead]
