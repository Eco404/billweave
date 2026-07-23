"""Record the receipt recognizer used by each parse job.

Revision ID: 0004_receipt_job_provider
Revises: 0003_plugin_registry
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0004_receipt_job_provider"
down_revision: str | Sequence[str] | None = "0003_plugin_registry"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.add_column(sa.Column("provider_plugin_id", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.drop_column("provider_plugin_id")
