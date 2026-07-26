"""replace receipt diagnostics consent with generic execution consent snapshots

Revision ID: 0009_plugin_execution_consents
Revises: 0008_receipt_diagnostic_consent
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0009_plugin_execution_consents"
down_revision: Union[str, None] = "0008_receipt_diagnostic_consent"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.add_column(sa.Column("execution_consent_snapshot_json", sa.JSON(), nullable=True))
        batch_op.drop_column("diagnostic_consent")


def downgrade() -> None:
    with op.batch_alter_table("receipt_parse_jobs") as batch_op:
        batch_op.add_column(
            sa.Column("diagnostic_consent", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.drop_column("execution_consent_snapshot_json")
