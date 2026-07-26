"""Record per-job consent for sensitive plugin diagnostics.

Revision ID: 0008_receipt_diagnostic_consent
Revises: 0007_receipt_result_versions
Create Date: 2026-07-26

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0008_receipt_diagnostic_consent"
down_revision: str | Sequence[str] | None = "0007_receipt_result_versions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.add_column(
            sa.Column("diagnostic_consent", sa.Boolean(), nullable=False, server_default=sa.false())
        )
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.alter_column("diagnostic_consent", server_default=None)


def downgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.drop_column("diagnostic_consent")
