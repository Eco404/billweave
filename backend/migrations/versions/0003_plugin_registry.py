"""Add the installed plugin registry.

Revision ID: 0003_plugin_registry
Revises: 0002_current_schema
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0003_plugin_registry"
down_revision: str | Sequence[str] | None = "0002_current_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "installed_plugins",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("plugin_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("version", sa.String(length=64), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("author", sa.String(length=128), nullable=True),
        sa.Column("homepage", sa.String(length=512), nullable=True),
        sa.Column("entrypoint", sa.String(length=255), nullable=False),
        sa.Column("billweave_version", sa.String(length=128), nullable=False),
        sa.Column("capabilities", sa.JSON(), nullable=False),
        sa.Column("manifest_json", sa.JSON(), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("installed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_installed_plugins_plugin_id", "installed_plugins", ["plugin_id"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_installed_plugins_plugin_id", table_name="installed_plugins")
    op.drop_table("installed_plugins")
