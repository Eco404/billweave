"""add multi payer expense support

Revision ID: 0003_expense_multi_payer_support
Revises: 0002_ledger_user_preferences
Create Date: 2026-04-02 00:30:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0003_expense_multi_payer_support"
down_revision: Union[str, Sequence[str], None] = "0002_ledger_user_preferences"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


expense_payer_mode = sa.Enum("single", "multi", name="expensepayermode", native_enum=False)


def upgrade() -> None:
    op.add_column(
        "expenses",
        sa.Column("payer_mode", expense_payer_mode, nullable=False, server_default="single"),
    )
    op.create_table(
        "expense_payers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("expense_id", sa.Integer(), nullable=False),
        sa.Column("member_id", sa.Integer(), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["expense_id"], ["expenses.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["member_id"], ["ledger_members.id"]),
    )
    op.create_index("ix_expense_payers_expense_id", "expense_payers", ["expense_id"])
    op.create_index("ix_expense_payers_member_id", "expense_payers", ["member_id"])
    op.execute(
        """
        INSERT INTO expense_payers (expense_id, member_id, amount_cents, created_at, updated_at)
        SELECT id, payer_member_id, total_amount_cents, created_at, updated_at
        FROM expenses
        """
    )


def downgrade() -> None:
    op.drop_index("ix_expense_payers_member_id", table_name="expense_payers")
    op.drop_index("ix_expense_payers_expense_id", table_name="expense_payers")
    op.drop_table("expense_payers")
    op.drop_column("expenses", "payer_mode")
