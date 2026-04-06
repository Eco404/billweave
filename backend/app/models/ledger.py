from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import AccessRole, SettlementCycle, SettlementMode

if TYPE_CHECKING:
    from backend.app.models.attachment import Attachment, ReceiptParseJob
    from backend.app.models.expense import Expense, ExpensePayer, ExpenseShare
    from backend.app.models.settlement import SettlementBatch, SettlementTransfer
    from backend.app.models.user import User


class Ledger(Base):
    __tablename__ = "ledgers"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="CNY")
    settlement_mode: Mapped[SettlementMode] = mapped_column(
        Enum(SettlementMode, native_enum=False),
        nullable=False,
        default=SettlementMode.MANUAL,
    )
    settlement_cycle: Mapped[SettlementCycle] = mapped_column(
        Enum(SettlementCycle, native_enum=False),
        nullable=False,
        default=SettlementCycle.MANUAL,
    )
    settlement_day: Mapped[int | None] = mapped_column(Integer)
    draft_auto_cleanup_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    draft_expiry_hours: Mapped[int] = mapped_column(Integer, default=24, nullable=False)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    members: Mapped[list["LedgerMember"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    accesses: Mapped[list["LedgerUserAccess"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    preferences: Mapped[list["LedgerUserPreference"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    expenses: Mapped[list["Expense"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    attachments: Mapped[list["Attachment"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    receipt_jobs: Mapped[list["ReceiptParseJob"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")
    settlement_batches: Mapped[list["SettlementBatch"]] = relationship(back_populates="ledger", cascade="all, delete-orphan")


class LedgerUserAccess(Base):
    __tablename__ = "ledger_user_access"
    __table_args__ = (UniqueConstraint("ledger_id", "user_id", name="uq_ledger_user"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    access_role: Mapped[AccessRole] = mapped_column(Enum(AccessRole, native_enum=False), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped[Ledger] = relationship(back_populates="accesses")
    user: Mapped["User"] = relationship(back_populates="ledger_accesses")


class LedgerUserPreference(Base):
    __tablename__ = "ledger_user_preferences"
    __table_args__ = (UniqueConstraint("ledger_id", "user_id", name="uq_ledger_user_preference"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped[Ledger] = relationship(back_populates="preferences")
    user: Mapped["User"] = relationship(back_populates="ledger_preferences")


class LedgerMember(Base):
    __tablename__ = "ledger_members"
    __table_args__ = (UniqueConstraint("ledger_id", "name", name="uq_ledger_member_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    linked_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped[Ledger] = relationship(back_populates="members")
    payer_expenses: Mapped[list["Expense"]] = relationship(
        back_populates="payer_member",
        foreign_keys="Expense.payer_member_id",
    )
    payer_links: Mapped[list["ExpensePayer"]] = relationship(back_populates="member")
    shares: Mapped[list["ExpenseShare"]] = relationship(back_populates="member")
    outgoing_transfers: Mapped[list["SettlementTransfer"]] = relationship(
        back_populates="from_member",
        foreign_keys="SettlementTransfer.from_member_id",
    )
    incoming_transfers: Mapped[list["SettlementTransfer"]] = relationship(
        back_populates="to_member",
        foreign_keys="SettlementTransfer.to_member_id",
    )
