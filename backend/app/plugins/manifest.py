from __future__ import annotations

import re
from typing import Any

from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.version import InvalidVersion, Version
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.version import APP_VERSION


PLUGIN_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_-]{2,63}$")
ENTRYPOINT_PATTERN = re.compile(
    r"^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*:[A-Za-z_][A-Za-z0-9_]*$"
)
CAPABILITY_PATTERN = re.compile(r"^[a-z][a-z0-9_.-]{1,63}$")
RESOURCE_PATH_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$")


class PluginManifest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(min_length=3, max_length=64)
    name: str = Field(min_length=1, max_length=128)
    version: str = Field(min_length=1, max_length=64)
    description: str | None = Field(default=None, max_length=4000)
    author: str | None = Field(default=None, max_length=128)
    homepage: str | None = Field(default=None, max_length=512)
    entrypoint: str = Field(min_length=3, max_length=255)
    billweave_version: str = Field(default=">=0.1.0,<1.0.0", min_length=1, max_length=128)
    capabilities: list[str] = Field(default_factory=list, max_length=64)
    requirements: str | None = Field(default=None, max_length=255)
    config_schema: str | None = Field(default=None, max_length=255)
    user_config_schema: str | None = Field(default=None, max_length=255)
    webui: str | None = Field(default=None, max_length=255)
    uses_models: bool = False

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        if not PLUGIN_ID_PATTERN.fullmatch(value):
            raise ValueError("must use lowercase letters, digits, underscores, or hyphens")
        return value

    @field_validator("version")
    @classmethod
    def validate_version(cls, value: str) -> str:
        try:
            Version(value)
        except InvalidVersion as exc:
            raise ValueError("must be a valid version") from exc
        return value

    @field_validator("entrypoint")
    @classmethod
    def validate_entrypoint(cls, value: str) -> str:
        if not ENTRYPOINT_PATTERN.fullmatch(value):
            raise ValueError("must have the form package.module:PluginClass")
        return value

    @field_validator("billweave_version")
    @classmethod
    def validate_billweave_version(cls, value: str) -> str:
        try:
            supported_versions = SpecifierSet(value)
        except InvalidSpecifier as exc:
            raise ValueError("must be a valid version specifier") from exc
        if Version(APP_VERSION) not in supported_versions:
            raise ValueError(f"does not support BillWeave {APP_VERSION}")
        return value

    @field_validator("capabilities")
    @classmethod
    def validate_capabilities(cls, values: list[str]) -> list[str]:
        normalized: list[str] = []
        for value in values:
            item = value.strip()
            if not CAPABILITY_PATTERN.fullmatch(item):
                raise ValueError(f"invalid capability: {value}")
            if item not in normalized:
                normalized.append(item)
        return normalized

    @field_validator("requirements", "config_schema", "user_config_schema", "webui")
    @classmethod
    def validate_resource_path(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not RESOURCE_PATH_PATTERN.fullmatch(value) or value.startswith(".") or ".." in value.split("/"):
            raise ValueError("must be a safe relative plugin path")
        return value

    def as_json(self) -> dict[str, Any]:
        return self.model_dump(mode="json")
