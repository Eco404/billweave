from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, TYPE_CHECKING

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import ModelGrantEffect, ModelTestStatus, ModelUsageStatus

if TYPE_CHECKING:
    from backend.app.models.user import User


class ModelProviderConnection(Base):
    __tablename__ = "model_provider_connections"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    adapter_type: Mapped[str] = mapped_column(String(64), nullable=False, default="openai_compatible")
    base_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    api_key_encrypted: Mapped[str | None] = mapped_column(Text)
    api_key_env_var: Mapped[str | None] = mapped_column(String(255))
    custom_headers_encrypted: Mapped[str | None] = mapped_column(Text)
    models_path: Mapped[str] = mapped_column(String(255), nullable=False, default="/models")
    chat_completions_path: Mapped[str] = mapped_column(String(255), nullable=False, default="/chat/completions")
    allow_private_network: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    allow_insecure_http: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    verify_tls: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    owner_user: Mapped["User | None"] = relationship(
        back_populates="model_provider_connections",
        foreign_keys=[owner_user_id],
    )
    profiles: Mapped[list["ModelProfile"]] = relationship(
        back_populates="connection",
        cascade="all, delete-orphan",
    )

    @property
    def is_shared(self) -> bool:
        return self.owner_user_id is None


class ModelProfile(Base):
    __tablename__ = "model_profiles"
    __table_args__ = (
        UniqueConstraint("connection_id", "name", name="uq_model_profile_connection_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    connection_id: Mapped[int] = mapped_column(
        ForeignKey("model_provider_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    model_id: Mapped[str] = mapped_column(String(255), nullable=False)
    capability_overrides: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False, default=dict)
    fetched_capabilities: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False, default=dict)
    default_parameters: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    extra_body: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    input_price_per_million: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    cached_input_price_per_million: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    output_price_per_million: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    max_concurrency: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    requests_per_minute: Mapped[int | None] = mapped_column(Integer)
    queue_timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    connect_timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    read_timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    connect_retries: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    http_retries: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    read_timeout_retries: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    daily_operation_limit: Mapped[int | None] = mapped_column(Integer)
    daily_request_limit: Mapped[int | None] = mapped_column(Integer)
    daily_token_limit: Mapped[int | None] = mapped_column(Integer)
    daily_cost_limit: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    privacy_notice_enabled: Mapped[bool | None] = mapped_column(Boolean)
    privacy_notice: Mapped[str | None] = mapped_column(Text)
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    connection: Mapped[ModelProviderConnection] = relationship(back_populates="profiles")
    grants: Mapped[list["ModelPluginGrant"]] = relationship(back_populates="profile", cascade="all, delete-orphan")


class ModelPluginGrant(Base):
    __tablename__ = "model_plugin_grants"
    __table_args__ = (
        UniqueConstraint("model_profile_id", "plugin_id", name="uq_model_plugin_grant"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    model_profile_id: Mapped[int] = mapped_column(
        ForeignKey("model_profiles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plugin_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    permission_groups: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    daily_operation_limit: Mapped[int | None] = mapped_column(Integer)
    daily_request_limit: Mapped[int | None] = mapped_column(Integer)
    daily_token_limit: Mapped[int | None] = mapped_column(Integer)
    daily_cost_limit: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    per_user_daily_operation_limit: Mapped[int | None] = mapped_column(Integer)
    per_user_daily_request_limit: Mapped[int | None] = mapped_column(Integer)
    per_user_daily_token_limit: Mapped[int | None] = mapped_column(Integer)
    per_user_daily_cost_limit: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    profile: Mapped[ModelProfile] = relationship(back_populates="grants")
    user_rules: Mapped[list["ModelPluginGrantUser"]] = relationship(
        back_populates="grant",
        cascade="all, delete-orphan",
    )


class ModelPluginGrantUser(Base):
    __tablename__ = "model_plugin_grant_users"
    __table_args__ = (
        UniqueConstraint("grant_id", "user_id", name="uq_model_plugin_grant_user"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    grant_id: Mapped[int] = mapped_column(
        ForeignKey("model_plugin_grants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    effect: Mapped[ModelGrantEffect] = mapped_column(String(16), nullable=False)

    grant: Mapped[ModelPluginGrant] = relationship(back_populates="user_rules")


class ModelUserPluginPreference(Base):
    __tablename__ = "model_user_plugin_preferences"
    __table_args__ = (
        UniqueConstraint("user_id", "plugin_id", name="uq_model_user_plugin_preference"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plugin_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    model_profile_id: Mapped[int] = mapped_column(ForeignKey("model_profiles.id", ondelete="CASCADE"), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    user: Mapped["User"] = relationship(back_populates="model_plugin_preferences")
    profile: Mapped[ModelProfile] = relationship()


class ModelProviderTestResult(Base):
    __tablename__ = "model_provider_test_results"

    id: Mapped[int] = mapped_column(primary_key=True)
    connection_id: Mapped[int] = mapped_column(ForeignKey("model_provider_connections.id", ondelete="CASCADE"), nullable=False)
    model_profile_id: Mapped[int | None] = mapped_column(ForeignKey("model_profiles.id", ondelete="CASCADE"))
    plugin_id: Mapped[str | None] = mapped_column(String(64))
    test_kind: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[ModelTestStatus] = mapped_column(String(16), nullable=False)
    connection_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    profile_revision: Mapped[int | None] = mapped_column(Integer)
    plugin_version: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    tested_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class ModelUsageRecord(Base):
    __tablename__ = "model_usage_records"

    id: Mapped[int] = mapped_column(primary_key=True)
    model_profile_id: Mapped[int | None] = mapped_column(ForeignKey("model_profiles.id", ondelete="SET NULL"), index=True)
    requesting_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    plugin_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    operation_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    usage_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[ModelUsageStatus] = mapped_column(String(16), nullable=False)
    provider_name_snapshot: Mapped[str] = mapped_column(String(128), nullable=False)
    profile_name_snapshot: Mapped[str] = mapped_column(String(128), nullable=False)
    model_id_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    input_tokens: Mapped[int | None] = mapped_column(Integer)
    cached_input_tokens: Mapped[int | None] = mapped_column(Integer)
    output_tokens: Mapped[int | None] = mapped_column(Integer)
    estimated_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_code: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)


class ExternalDataConsent(Base):
    __tablename__ = "external_data_consents"
    __table_args__ = (
        UniqueConstraint("user_id", "plugin_id", "model_profile_id", name="uq_external_data_consent"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    plugin_id: Mapped[str] = mapped_column(String(64), nullable=False)
    model_profile_id: Mapped[int] = mapped_column(ForeignKey("model_profiles.id", ondelete="CASCADE"), nullable=False)
    connection_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    profile_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    consented_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value_json: Mapped[Any] = mapped_column(JSON, nullable=False)
    updated_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
