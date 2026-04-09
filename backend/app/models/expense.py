from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, DateTime, Enum, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import ExpensePayerMode, ExpenseSourceType

if TYPE_CHECKING:
    from backend.app.models.attachment import Attachment, ReceiptParseJob
    from backend.app.models.ledger import Ledger, LedgerMember
    from backend.app.models.settlement import SettlementBatchExpense


class Expense(Base):
    __tablename__ = "expenses"

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    payer_member_id: Mapped[int] = mapped_column(ForeignKey("ledger_members.id"), nullable=False, index=True)
    payer_mode: Mapped[ExpensePayerMode] = mapped_column(
        Enum(ExpensePayerMode, native_enum=False),
        nullable=False,
        default=ExpensePayerMode.SINGLE,
    )
    merchant_name: Mapped[str | None] = mapped_column(String(255))
    note: Mapped[str | None] = mapped_column(Text)
    expense_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    total_amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False)
    source_type: Mapped[ExpenseSourceType] = mapped_column(
        Enum(ExpenseSourceType, native_enum=False),
        nullable=False,
        default=ExpenseSourceType.MANUAL,
    )
    receipt_parse_job_id: Mapped[int | None] = mapped_column(ForeignKey("receipt_parse_jobs.id"))
    allocation_input_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    updated_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped["Ledger"] = relationship(back_populates="expenses")
    payer_member: Mapped["LedgerMember"] = relationship(back_populates="payer_expenses", foreign_keys=[payer_member_id])
    payers: Mapped[list["ExpensePayer"]] = relationship(back_populates="expense", cascade="all, delete-orphan")
    shares: Mapped[list["ExpenseShare"]] = relationship(back_populates="expense", cascade="all, delete-orphan")
    parse_job: Mapped["ReceiptParseJob | None"] = relationship(back_populates="expenses")
    attachment_links: Mapped[list["Attachment"]] = relationship(back_populates="expense")
    batch_links: Mapped[list["SettlementBatchExpense"]] = relationship(back_populates="expense", cascade="all, delete-orphan")


class ExpensePayer(Base):
    __tablename__ = "expense_payers"

    id: Mapped[int] = mapped_column(primary_key=True)
    expense_id: Mapped[int] = mapped_column(ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False, index=True)
    member_id: Mapped[int] = mapped_column(ForeignKey("ledger_members.id"), nullable=False, index=True)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    expense: Mapped[Expense] = relationship(back_populates="payers")
    member: Mapped["LedgerMember"] = relationship(back_populates="payer_links")


class ExpenseShare(Base):
    __tablename__ = "expense_shares"

    id: Mapped[int] = mapped_column(primary_key=True)
    expense_id: Mapped[int] = mapped_column(ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False, index=True)
    member_id: Mapped[int] = mapped_column(ForeignKey("ledger_members.id"), nullable=False, index=True)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    expense: Mapped[Expense] = relationship(back_populates="shares")
    member: Mapped["LedgerMember"] = relationship(back_populates="shares")
