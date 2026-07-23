from __future__ import annotations

from datetime import datetime
from typing import Any
from typing import TYPE_CHECKING

from sqlalchemy import JSON, DateTime, Enum, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import ReceiptJobStatus

if TYPE_CHECKING:
    from backend.app.models.expense import Expense
    from backend.app.models.ledger import Ledger


class Attachment(Base):
    __tablename__ = "attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    expense_id: Mapped[int | None] = mapped_column(ForeignKey("expenses.id"), nullable=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_name: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    uploaded_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped["Ledger"] = relationship(back_populates="attachments")
    expense: Mapped["Expense | None"] = relationship(back_populates="attachment_links")
    parse_jobs: Mapped[list["ReceiptParseJob"]] = relationship(back_populates="attachment", cascade="all, delete-orphan")


class ReceiptParseJob(Base):
    __tablename__ = "receipt_parse_jobs"

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    attachment_id: Mapped[int] = mapped_column(ForeignKey("attachments.id", ondelete="CASCADE"), nullable=False, index=True)
    status: Mapped[ReceiptJobStatus] = mapped_column(
        Enum(ReceiptJobStatus, native_enum=False),
        nullable=False,
        default=ReceiptJobStatus.QUEUED,
    )
    raw_text: Mapped[str | None] = mapped_column(Text)
    parsed_result_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    error_message: Mapped[str | None] = mapped_column(Text)
    provider_plugin_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    ledger: Mapped["Ledger"] = relationship(back_populates="receipt_jobs")
    attachment: Mapped[Attachment] = relationship(back_populates="parse_jobs")
    expenses: Mapped[list["Expense"]] = relationship(back_populates="parse_job")
