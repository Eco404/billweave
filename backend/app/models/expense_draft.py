from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base

if TYPE_CHECKING:
    from backend.app.models.attachment import Attachment, ReceiptParseJob
    from backend.app.models.ledger import Ledger


class ExpenseDraft(Base):
    __tablename__ = "expense_drafts"

    id: Mapped[int] = mapped_column(primary_key=True)
    ledger_id: Mapped[int] = mapped_column(ForeignKey("ledgers.id", ondelete="CASCADE"), nullable=False, index=True)
    attachment_id: Mapped[int | None] = mapped_column(ForeignKey("attachments.id", ondelete="SET NULL"), index=True)
    receipt_parse_job_id: Mapped[int | None] = mapped_column(
        ForeignKey("receipt_parse_jobs.id", ondelete="SET NULL"),
        index=True,
    )
    payload_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    ledger: Mapped["Ledger"] = relationship()
    attachment: Mapped["Attachment | None"] = relationship()
    receipt_parse_job: Mapped["ReceiptParseJob | None"] = relationship()
