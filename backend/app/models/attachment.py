from __future__ import annotations

from datetime import datetime
from typing import Any
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, JSON, DateTime, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import ReceiptJobStatus

if TYPE_CHECKING:
    from backend.app.models.expense import Expense
    from backend.app.models.ledger import Ledger
    from backend.app.models.model_provider import ModelProfile
    from backend.app.models.user import User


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
    requested_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    model_profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("model_profiles.id", ondelete="SET NULL"), nullable=True, index=True
    )
    diagnostic_consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    ledger: Mapped["Ledger"] = relationship(back_populates="receipt_jobs")
    attachment: Mapped[Attachment] = relationship(back_populates="parse_jobs")
    expenses: Mapped[list["Expense"]] = relationship(back_populates="parse_job")
    requested_by_user: Mapped["User"] = relationship()
    model_profile: Mapped["ModelProfile | None"] = relationship()
    result_versions: Mapped[list["ReceiptParseResultVersion"]] = relationship(
        back_populates="job", cascade="all, delete-orphan", order_by="ReceiptParseResultVersion.version_number"
    )


class ReceiptParseResultVersion(Base):
    __tablename__ = "receipt_parse_result_versions"
    __table_args__ = (UniqueConstraint("receipt_parse_job_id", "version_number", name="uq_receipt_result_job_version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    receipt_parse_job_id: Mapped[int] = mapped_column(
        ForeignKey("receipt_parse_jobs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    result_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    result_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    provider_plugin_id: Mapped[str | None] = mapped_column(String(64))
    provider_plugin_version: Mapped[str | None] = mapped_column(String(64))
    model_profile_id: Mapped[int | None] = mapped_column(ForeignKey("model_profiles.id", ondelete="SET NULL"))
    model_profile_revision: Mapped[int | None] = mapped_column(Integer)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    job: Mapped[ReceiptParseJob] = relationship(back_populates="result_versions")
