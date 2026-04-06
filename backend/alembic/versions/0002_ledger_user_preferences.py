"""add ledger user preferences

Revision ID: 0002_ledger_user_preferences
Revises: 0001_initial_schema
Create Date: 2026-04-02 00:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0002_ledger_user_preferences"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "ledger_user_preferences",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("ledger_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("is_pinned", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("pinned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["ledger_id"], ["ledgers.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("ledger_id", "user_id", name="uq_ledger_user_preference"),
    )
    op.create_index("ix_ledger_user_preferences_ledger_id", "ledger_user_preferences", ["ledger_id"])
    op.create_index("ix_ledger_user_preferences_user_id", "ledger_user_preferences", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_ledger_user_preferences_user_id", table_name="ledger_user_preferences")
    op.drop_index("ix_ledger_user_preferences_ledger_id", table_name="ledger_user_preferences")
    op.drop_table("ledger_user_preferences")
