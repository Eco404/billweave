from datetime import datetime
from typing import Literal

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
    capabilities: list[str]
    is_enabled: bool
    is_loaded: bool
    runtime_state: Literal["disabled", "enabled", "error"]
    last_error: str | None = None
    installed_at: datetime
    updated_at: datetime


class RuntimeCapabilityProviderRead(APIModel):
    plugin_id: str
    name: str
    version: str


class RuntimeCapabilityRead(APIModel):
    capability: str
    providers: list[RuntimeCapabilityProviderRead]


class RuntimeCapabilitiesRead(APIModel):
    capabilities: list[RuntimeCapabilityRead]
