"""Add immutable receipt parse result versions.

Revision ID: 0007_receipt_result_versions
Revises: 0006_receipt_background_jobs
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0007_receipt_result_versions"
down_revision: str | Sequence[str] | None = "0006_receipt_background_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "receipt_parse_result_versions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("receipt_parse_job_id", sa.Integer(), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("result_kind", sa.String(length=32), nullable=False),
        sa.Column("result_json", sa.JSON(), nullable=False),
        sa.Column("provider_plugin_id", sa.String(length=64), nullable=True),
        sa.Column("provider_plugin_version", sa.String(length=64), nullable=True),
        sa.Column("model_profile_id", sa.Integer(), nullable=True),
        sa.Column("model_profile_revision", sa.Integer(), nullable=True),
        sa.Column("created_by_user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["model_profile_id"], ["model_profiles.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["receipt_parse_job_id"], ["receipt_parse_jobs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("receipt_parse_job_id", "version_number", name="uq_receipt_result_job_version"),
    )
    op.create_index(
        "ix_receipt_parse_result_versions_receipt_parse_job_id",
        "receipt_parse_result_versions",
        ["receipt_parse_job_id"],
    )

    op.execute(
        sa.text(
            "INSERT INTO receipt_parse_result_versions ("
            "receipt_parse_job_id, version_number, result_kind, result_json, provider_plugin_id, "
            "model_profile_id, created_by_user_id, created_at"
            ") SELECT id, 1, 'provider', parsed_result_json, provider_plugin_id, model_profile_id, "
            "requested_by_user_id, COALESCE(finished_at, updated_at) FROM receipt_parse_jobs "
            "WHERE status = 'DONE' AND parsed_result_json IS NOT NULL"
        )
    )


def downgrade() -> None:
    op.drop_index(
        "ix_receipt_parse_result_versions_receipt_parse_job_id",
        table_name="receipt_parse_result_versions",
    )
    op.drop_table("receipt_parse_result_versions")
