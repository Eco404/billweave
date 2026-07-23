"""Add centrally managed model providers and access policies.

Revision ID: 0005_model_gateway
Revises: 0004_receipt_job_provider
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0005_model_gateway"
down_revision: str | Sequence[str] | None = "0004_receipt_job_provider"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "model_provider_connections",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("owner_user_id", sa.Integer(), nullable=True),
        sa.Column("created_by_user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("adapter_type", sa.String(length=64), nullable=False),
        sa.Column("base_url", sa.String(length=1024), nullable=False),
        sa.Column("api_key_encrypted", sa.Text(), nullable=True),
        sa.Column("api_key_env_var", sa.String(length=255), nullable=True),
        sa.Column("custom_headers_encrypted", sa.Text(), nullable=True),
        sa.Column("models_path", sa.String(length=255), nullable=False),
        sa.Column("chat_completions_path", sa.String(length=255), nullable=False),
        sa.Column("allow_private_network", sa.Boolean(), nullable=False),
        sa.Column("allow_insecure_http", sa.Boolean(), nullable=False),
        sa.Column("verify_tls", sa.Boolean(), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["owner_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_model_provider_connections_owner_user_id", "model_provider_connections", ["owner_user_id"])

    op.create_table(
        "model_profiles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("connection_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("model_id", sa.String(length=255), nullable=False),
        sa.Column("capability_overrides", sa.JSON(), nullable=False),
        sa.Column("fetched_capabilities", sa.JSON(), nullable=False),
        sa.Column("default_parameters", sa.JSON(), nullable=False),
        sa.Column("extra_body", sa.JSON(), nullable=False),
        sa.Column("input_price_per_million", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("cached_input_price_per_million", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("output_price_per_million", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("max_concurrency", sa.Integer(), nullable=False),
        sa.Column("requests_per_minute", sa.Integer(), nullable=True),
        sa.Column("queue_timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("connect_timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("read_timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("connect_retries", sa.Integer(), nullable=False),
        sa.Column("http_retries", sa.Integer(), nullable=False),
        sa.Column("read_timeout_retries", sa.Integer(), nullable=False),
        sa.Column("daily_operation_limit", sa.Integer(), nullable=True),
        sa.Column("daily_request_limit", sa.Integer(), nullable=True),
        sa.Column("daily_token_limit", sa.Integer(), nullable=True),
        sa.Column("daily_cost_limit", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("privacy_notice_enabled", sa.Boolean(), nullable=True),
        sa.Column("privacy_notice", sa.Text(), nullable=True),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["connection_id"], ["model_provider_connections.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("connection_id", "name", name="uq_model_profile_connection_name"),
    )
    op.create_index("ix_model_profiles_connection_id", "model_profiles", ["connection_id"])

    op.create_table(
        "model_plugin_grants",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("model_profile_id", sa.Integer(), nullable=False),
        sa.Column("plugin_id", sa.String(length=64), nullable=False),
        sa.Column("permission_groups", sa.JSON(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("daily_operation_limit", sa.Integer(), nullable=True),
        sa.Column("daily_request_limit", sa.Integer(), nullable=True),
        sa.Column("daily_token_limit", sa.Integer(), nullable=True),
        sa.Column("daily_cost_limit", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("per_user_daily_operation_limit", sa.Integer(), nullable=True),
        sa.Column("per_user_daily_request_limit", sa.Integer(), nullable=True),
        sa.Column("per_user_daily_token_limit", sa.Integer(), nullable=True),
        sa.Column("per_user_daily_cost_limit", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("created_by_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("model_profile_id", "plugin_id", name="uq_model_plugin_grant"),
    )
    op.create_index("ix_model_plugin_grants_model_profile_id", "model_plugin_grants", ["model_profile_id"])
    op.create_index("ix_model_plugin_grants_plugin_id", "model_plugin_grants", ["plugin_id"])

    op.create_table(
        "model_plugin_grant_users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("grant_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("effect", sa.String(length=16), nullable=False),
        sa.ForeignKeyConstraint(["grant_id"], ["model_plugin_grants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("grant_id", "user_id", name="uq_model_plugin_grant_user"),
    )
    op.create_index("ix_model_plugin_grant_users_grant_id", "model_plugin_grant_users", ["grant_id"])
    op.create_index("ix_model_plugin_grant_users_user_id", "model_plugin_grant_users", ["user_id"])

    op.create_table(
        "model_user_plugin_preferences",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("plugin_id", sa.String(length=64), nullable=False),
        sa.Column("model_profile_id", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "plugin_id", name="uq_model_user_plugin_preference"),
    )
    op.create_index("ix_model_user_plugin_preferences_plugin_id", "model_user_plugin_preferences", ["plugin_id"])
    op.create_index("ix_model_user_plugin_preferences_user_id", "model_user_plugin_preferences", ["user_id"])

    op.create_table(
        "model_provider_test_results",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("connection_id", sa.Integer(), nullable=False),
        sa.Column("model_profile_id", sa.Integer(), nullable=True),
        sa.Column("plugin_id", sa.String(length=64), nullable=True),
        sa.Column("test_kind", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("connection_revision", sa.Integer(), nullable=False),
        sa.Column("profile_revision", sa.Integer(), nullable=True),
        sa.Column("plugin_version", sa.String(length=64), nullable=True),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("tested_by_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["connection_id"], ["model_provider_connections.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tested_by_user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_table(
        "model_usage_records",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("model_profile_id", sa.Integer(), nullable=True),
        sa.Column("requesting_user_id", sa.Integer(), nullable=False),
        sa.Column("plugin_id", sa.String(length=64), nullable=False),
        sa.Column("operation_id", sa.String(length=64), nullable=False),
        sa.Column("usage_kind", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("provider_name_snapshot", sa.String(length=128), nullable=False),
        sa.Column("profile_name_snapshot", sa.String(length=128), nullable=False),
        sa.Column("model_id_snapshot", sa.String(length=255), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("cached_input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("estimated_cost", sa.Numeric(precision=18, scale=6), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("retry_count", sa.Integer(), nullable=False),
        sa.Column("error_code", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["requesting_user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_model_usage_records_created_at", "model_usage_records", ["created_at"])
    op.create_index("ix_model_usage_records_model_profile_id", "model_usage_records", ["model_profile_id"])
    op.create_index("ix_model_usage_records_operation_id", "model_usage_records", ["operation_id"])
    op.create_index("ix_model_usage_records_plugin_id", "model_usage_records", ["plugin_id"])
    op.create_index("ix_model_usage_records_requesting_user_id", "model_usage_records", ["requesting_user_id"])

    op.create_table(
        "external_data_consents",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("plugin_id", sa.String(length=64), nullable=False),
        sa.Column("model_profile_id", sa.Integer(), nullable=False),
        sa.Column("connection_revision", sa.Integer(), nullable=False),
        sa.Column("profile_revision", sa.Integer(), nullable=False),
        sa.Column("consented_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "plugin_id", "model_profile_id", name="uq_external_data_consent"),
    )

    op.create_table(
        "system_settings",
        sa.Column("key", sa.String(length=128), nullable=False),
        sa.Column("value_json", sa.JSON(), nullable=False),
        sa.Column("updated_by_user_id", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("system_settings")
    op.drop_table("external_data_consents")
    op.drop_index("ix_model_usage_records_requesting_user_id", table_name="model_usage_records")
    op.drop_index("ix_model_usage_records_plugin_id", table_name="model_usage_records")
    op.drop_index("ix_model_usage_records_operation_id", table_name="model_usage_records")
    op.drop_index("ix_model_usage_records_model_profile_id", table_name="model_usage_records")
    op.drop_index("ix_model_usage_records_created_at", table_name="model_usage_records")
    op.drop_table("model_usage_records")
    op.drop_table("model_provider_test_results")
    op.drop_index("ix_model_user_plugin_preferences_user_id", table_name="model_user_plugin_preferences")
    op.drop_index("ix_model_user_plugin_preferences_plugin_id", table_name="model_user_plugin_preferences")
    op.drop_table("model_user_plugin_preferences")
    op.drop_index("ix_model_plugin_grant_users_user_id", table_name="model_plugin_grant_users")
    op.drop_index("ix_model_plugin_grant_users_grant_id", table_name="model_plugin_grant_users")
    op.drop_table("model_plugin_grant_users")
    op.drop_index("ix_model_plugin_grants_plugin_id", table_name="model_plugin_grants")
    op.drop_index("ix_model_plugin_grants_model_profile_id", table_name="model_plugin_grants")
    op.drop_table("model_plugin_grants")
    op.drop_index("ix_model_profiles_connection_id", table_name="model_profiles")
    op.drop_table("model_profiles")
    op.drop_index("ix_model_provider_connections_owner_user_id", table_name="model_provider_connections")
    op.drop_table("model_provider_connections")
