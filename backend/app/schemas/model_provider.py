from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from backend.app.models.enums import PermissionGroup
from backend.app.schemas.common import APIModel


CapabilityState = Literal["unknown", "supported", "unsupported"]


class ModelProviderConnectionCreate(APIModel):
    name: str = Field(min_length=1, max_length=128)
    base_url: str = Field(min_length=1, max_length=1024)
    api_key: str | None = Field(default=None, max_length=8192)
    api_key_env_var: str | None = Field(default=None, max_length=255)
    custom_headers: dict[str, str] = Field(default_factory=dict)
    models_path: str = Field(default="/models", min_length=1, max_length=255)
    chat_completions_path: str = Field(default="/chat/completions", min_length=1, max_length=255)
    allow_private_network: bool = False
    allow_insecure_http: bool = False
    verify_tls: bool = True
    is_enabled: bool = True

    @field_validator("api_key_env_var")
    @classmethod
    def validate_environment_name(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip()
        if not normalized.startswith("BILLWEAVE_MODEL_KEY_") or not normalized.replace("_", "").isalnum():
            raise ValueError("Environment variable must use the BILLWEAVE_MODEL_KEY_ prefix.")
        return normalized

    @field_validator("models_path", "chat_completions_path")
    @classmethod
    def validate_endpoint_path(cls, value: str) -> str:
        if not value.startswith("/") or "://" in value or "?" in value or "#" in value:
            raise ValueError("Endpoint override must be an absolute URL path.")
        return value

    @field_validator("custom_headers")
    @classmethod
    def validate_headers(cls, value: dict[str, str]) -> dict[str, str]:
        blocked = {"host", "content-length", "connection", "transfer-encoding"}
        for name, header_value in value.items():
            if not name.strip() or name.lower() in blocked or "\n" in name or "\r" in name:
                raise ValueError(f"Header {name!r} is not allowed.")
            if "\n" in header_value or "\r" in header_value:
                raise ValueError(f"Header {name!r} contains an invalid value.")
        return value


class ModelProviderConnectionUpdate(ModelProviderConnectionCreate):
    clear_api_key: bool = False
    clear_custom_headers: bool = False


class ModelProviderConnectionRead(APIModel):
    id: int
    owner_user_id: int | None
    name: str
    adapter_type: str
    base_url: str
    has_api_key: bool
    api_key_env_var: str | None
    custom_header_names: list[str]
    models_path: str
    chat_completions_path: str
    allow_private_network: bool
    allow_insecure_http: bool
    verify_tls: bool
    is_enabled: bool
    revision: int
    is_shared: bool
    created_at: datetime
    updated_at: datetime


class ModelProfileCreate(APIModel):
    name: str = Field(min_length=1, max_length=128)
    model_id: str = Field(min_length=1, max_length=255)
    capability_overrides: dict[str, CapabilityState] = Field(default_factory=dict)
    default_parameters: dict[str, Any] = Field(default_factory=dict)
    extra_body: dict[str, Any] = Field(default_factory=dict)
    input_price_per_million: Decimal | None = Field(default=None, ge=0)
    cached_input_price_per_million: Decimal | None = Field(default=None, ge=0)
    output_price_per_million: Decimal | None = Field(default=None, ge=0)
    max_concurrency: int = Field(default=1, ge=1, le=32)
    requests_per_minute: int | None = Field(default=None, ge=1, le=100000)
    queue_timeout_seconds: int = Field(default=120, ge=1, le=3600)
    connect_timeout_seconds: int = Field(default=20, ge=1, le=600)
    read_timeout_seconds: int = Field(default=120, ge=1, le=3600)
    connect_retries: int = Field(default=2, ge=0, le=5)
    http_retries: int = Field(default=2, ge=0, le=5)
    read_timeout_retries: int = Field(default=0, ge=0, le=5)
    daily_operation_limit: int | None = Field(default=None, ge=1)
    daily_request_limit: int | None = Field(default=None, ge=1)
    daily_token_limit: int | None = Field(default=None, ge=1)
    daily_cost_limit: Decimal | None = Field(default=None, ge=0)
    privacy_notice_enabled: bool | None = None
    privacy_notice: str | None = Field(default=None, max_length=4000)
    is_enabled: bool = True

    @model_validator(mode="after")
    def validate_parameters(self):
        protected = {"model", "messages", "tools", "tool_choice", "response_format", "stream"}
        if protected.intersection(self.extra_body):
            raise ValueError("Advanced request body cannot override core request fields.")
        return self


class ModelProfileUpdate(ModelProfileCreate):
    pass


class ModelProfileEnabledUpdate(APIModel):
    is_enabled: bool


class ModelProfileRead(APIModel):
    id: int
    connection_id: int
    name: str
    model_id: str
    capability_overrides: dict[str, CapabilityState]
    fetched_capabilities: dict[str, CapabilityState]
    effective_capabilities: dict[str, CapabilityState]
    default_parameters: dict[str, Any]
    extra_body: dict[str, Any]
    input_price_per_million: Decimal | None
    cached_input_price_per_million: Decimal | None
    output_price_per_million: Decimal | None
    max_concurrency: int
    requests_per_minute: int | None
    queue_timeout_seconds: int
    connect_timeout_seconds: int
    read_timeout_seconds: int
    connect_retries: int
    http_retries: int
    read_timeout_retries: int
    daily_operation_limit: int | None
    daily_request_limit: int | None
    daily_token_limit: int | None
    daily_cost_limit: Decimal | None
    privacy_notice_enabled: bool | None
    privacy_notice: str | None
    is_enabled: bool
    revision: int
    created_at: datetime
    updated_at: datetime


class ModelProviderBundleRead(APIModel):
    connection: ModelProviderConnectionRead
    profiles: list[ModelProfileRead]


class ModelPluginGrantUpdate(APIModel):
    plugin_id: str = Field(min_length=1, max_length=64)
    permission_groups: list[PermissionGroup] = Field(default_factory=list)
    allowed_user_ids: list[int] = Field(default_factory=list)
    denied_user_ids: list[int] = Field(default_factory=list)
    is_default: bool = False
    daily_operation_limit: int | None = Field(default=None, ge=1)
    daily_request_limit: int | None = Field(default=None, ge=1)
    daily_token_limit: int | None = Field(default=None, ge=1)
    daily_cost_limit: Decimal | None = Field(default=None, ge=0)
    per_user_daily_operation_limit: int | None = Field(default=None, ge=1)
    per_user_daily_request_limit: int | None = Field(default=None, ge=1)
    per_user_daily_token_limit: int | None = Field(default=None, ge=1)
    per_user_daily_cost_limit: Decimal | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_user_rules(self):
        if set(self.allowed_user_ids).intersection(self.denied_user_ids):
            raise ValueError("A user cannot be both allowed and denied.")
        return self


class ModelPluginGrantRead(ModelPluginGrantUpdate):
    id: int
    model_profile_id: int
    created_at: datetime
    updated_at: datetime


class AvailableModelProfileRead(APIModel):
    id: int
    connection_name: str
    profile_name: str
    model_id: str
    is_shared: bool
    is_default: bool
    revision: int
    effective_capabilities: dict[str, CapabilityState]
    target_host: str
    privacy_notice_enabled: bool
    privacy_notice: str | None
    consent_required: bool
    consented: bool


class ModelPreferenceUpdate(APIModel):
    model_profile_id: int


class ExternalDataConsentCreate(APIModel):
    model_profile_id: int


class ModelCatalogRead(APIModel):
    model_ids: list[str]
    raw_capabilities: dict[str, dict[str, CapabilityState]] = Field(default_factory=dict)


class ModelTestRequest(APIModel):
    kind: Literal["connection", "capability", "vision", "tools", "json_schema"] = "connection"


class ModelTestResultRead(APIModel):
    kind: str
    status: Literal["passed", "failed"]
    message: str
    latency_ms: int | None = None


class ModelUsageSummaryRead(APIModel):
    operation_count: int
    request_count: int
    input_tokens: int
    cached_input_tokens: int
    output_tokens: int
    estimated_cost: Decimal
