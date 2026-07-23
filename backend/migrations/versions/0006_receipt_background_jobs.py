"""Persist receipt task actors and selected model profiles.

Revision ID: 0006_receipt_background_jobs
Revises: 0005_model_gateway
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0006_receipt_background_jobs"
down_revision: str | Sequence[str] | None = "0005_model_gateway"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.add_column(sa.Column("requested_by_user_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("model_profile_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_receipt_parse_jobs_requested_by_user_id_users",
            "users",
            ["requested_by_user_id"],
            ["id"],
        )
        batch_op.create_foreign_key(
            "fk_receipt_parse_jobs_model_profile_id_model_profiles",
            "model_profiles",
            ["model_profile_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.execute(
        sa.text(
            "UPDATE receipt_parse_jobs "
            "SET requested_by_user_id = ("
            "SELECT attachments.uploaded_by_user_id FROM attachments "
            "WHERE attachments.id = receipt_parse_jobs.attachment_id"
            ") WHERE requested_by_user_id IS NULL"
        )
    )
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.alter_column("requested_by_user_id", existing_type=sa.Integer(), nullable=False)
        batch_op.create_index("ix_receipt_parse_jobs_requested_by_user_id", ["requested_by_user_id"])
        batch_op.create_index("ix_receipt_parse_jobs_model_profile_id", ["model_profile_id"])


def downgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.drop_index("ix_receipt_parse_jobs_model_profile_id")
        batch_op.drop_index("ix_receipt_parse_jobs_requested_by_user_id")
        batch_op.drop_constraint("fk_receipt_parse_jobs_model_profile_id_model_profiles", type_="foreignkey")
        batch_op.drop_constraint("fk_receipt_parse_jobs_requested_by_user_id_users", type_="foreignkey")
        batch_op.drop_column("model_profile_id")
        batch_op.drop_column("requested_by_user_id")
