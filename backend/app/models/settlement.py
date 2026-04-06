from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import Date, DateTime, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import SettlementBatchStatus, SettlementMode, TransferStatus

if TYPE_CHECKING:
    from backend.app.models.expense import Expense
    from backend.app.models.ledger import Ledger, LedgerMember


class SettlementBatch(Base):
    __tablename__ = "settlement_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    mode: Mapped[SettlementMode] = mapped_column(Enum(SettlementMode, native_enum=False), nullable=False)
    period_start: Mapped[date | None] = mapped_column(Date)
    period_end: Mapped[date | None] = mapped_column(Date)
    status: Mapped[SettlementBatchStatus] = mapped_column(
        Enum(SettlementBatchStatus, native_enum=False),
        nullable=False,
        default=SettlementBatchStatus.DRAFT,
    )
    scope_hash: Mapped[str | None] = mapped_column(String(128))
    created_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)

    ledger: Mapped["Ledger"] = relationship(back_populates="settlement_batches")
    expenses: Mapped[list["SettlementBatchExpense"]] = relationship(back_populates="batch", cascade="all, delete-orphan")
    transfers: Mapped[list["SettlementTransfer"]] = relationship(back_populates="batch", cascade="all, delete-orphan")


class SettlementBatchExpense(Base):
    __tablename__ = "settlement_batch_expenses"
    __table_args__ = (UniqueConstraint("batch_id", "expense_id", name="uq_batch_expense"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("settlement_batches.id", ondelete="CASCADE"), nullable=False)
    expense_id: Mapped[int] = mapped_column(ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False)

    batch: Mapped[SettlementBatch] = relationship(back_populates="expenses")
    expense: Mapped["Expense"] = relationship(back_populates="batch_links")


class SettlementTransfer(Base):
    __tablename__ = "settlement_transfers"

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("settlement_batches.id", ondelete="CASCADE"), nullable=False, index=True)
    from_member_id: Mapped[int] = mapped_column(ForeignKey("ledger_members.id"), nullable=False)
    to_member_id: Mapped[int] = mapped_column(ForeignKey("ledger_members.id"), nullable=False)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[TransferStatus] = mapped_column(
        Enum(TransferStatus, native_enum=False),
        nullable=False,
        default=TransferStatus.PENDING,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    batch: Mapped[SettlementBatch] = relationship(back_populates="transfers")
    from_member: Mapped["LedgerMember"] = relationship(back_populates="outgoing_transfers", foreign_keys=[from_member_id])
    to_member: Mapped["LedgerMember"] = relationship(back_populates="incoming_transfers", foreign_keys=[to_member_id])

