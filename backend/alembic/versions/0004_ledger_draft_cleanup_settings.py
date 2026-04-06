"""add ledger draft cleanup settings

Revision ID: 0004_ledger_draft_cleanup_settings
Revises: 0003_expense_multi_payer_support
Create Date: 2026-04-05 15:20:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004_ledger_draft_cleanup_settings"
down_revision: Union[str, Sequence[str], None] = "0003_expense_multi_payer_support"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "ledgers",
        sa.Column("draft_auto_cleanup_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "ledgers",
        sa.Column("draft_expiry_hours", sa.Integer(), nullable=False, server_default="24"),
    )


def downgrade() -> None:
    op.drop_column("ledgers", "draft_expiry_hours")
    op.drop_column("ledgers", "draft_auto_cleanup_enabled")
