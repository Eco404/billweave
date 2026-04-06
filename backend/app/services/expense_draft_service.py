from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.security import utcnow
from backend.app.models.attachment import Attachment, ReceiptParseJob
from backend.app.models.expense_draft import ExpenseDraft
from backend.app.models.ledger import Ledger
from backend.app.schemas.expense_draft import ExpenseDraftUpsert


def _normalize_payload_json(
    payload_json: dict[str, Any] | None,
    *,
    attachment_id: int | None,
    receipt_parse_job_id: int | None,
) -> dict[str, Any] | None:
    if payload_json is None:
        if attachment_id is None and receipt_parse_job_id is None:
            return None
        payload_json = {}

    normalized = dict(payload_json)
    normalized["attachment_id"] = attachment_id
    normalized["receipt_parse_job_id"] = receipt_parse_job_id
    return normalized


def _validate_references(
    db: Session,
    ledger_id: int,
    *,
    attachment_id: int | None,
    receipt_parse_job_id: int | None,
) -> tuple[int | None, int | None]:
    attachment: Attachment | None = None
    receipt_job: ReceiptParseJob | None = None

    if attachment_id is not None:
        attachment = db.get(Attachment, attachment_id)
        if not attachment or attachment.ledger_id != ledger_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="草稿票据不属于当前账本。",
            )
        if attachment.expense_id is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="该票据已经绑定到正式账单。",
            )

    if receipt_parse_job_id is not None:
        receipt_job = db.get(ReceiptParseJob, receipt_parse_job_id)
        if not receipt_job or receipt_job.ledger_id != ledger_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="草稿解析任务不属于当前账本。",
            )

    if receipt_job is not None and attachment is None:
        attachment = db.get(Attachment, receipt_job.attachment_id)
        attachment_id = receipt_job.attachment_id

    if attachment is not None and receipt_job is not None and receipt_job.attachment_id != attachment.id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="草稿票据与解析结果不匹配。",
        )

    return attachment_id, receipt_parse_job_id


def list_expense_drafts(db: Session, ledger_id: int) -> list[ExpenseDraft]:
    return list(
        db.scalars(
            select(ExpenseDraft)
            .where(ExpenseDraft.ledger_id == ledger_id)
            .order_by(ExpenseDraft.updated_at.desc(), ExpenseDraft.id.desc())
        )
    )


def get_expense_draft(db: Session, ledger_id: int, draft_id: int) -> ExpenseDraft:
    draft = db.scalar(
        select(ExpenseDraft).where(ExpenseDraft.ledger_id == ledger_id, ExpenseDraft.id == draft_id)
    )
    if not draft:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="账单草稿不存在。")
    return draft


def create_expense_draft(
    db: Session,
    ledger_id: int,
    created_by_user_id: int,
    payload: ExpenseDraftUpsert,
) -> ExpenseDraft:
    attachment_id, receipt_parse_job_id = _validate_references(
        db,
        ledger_id,
        attachment_id=payload.attachment_id,
        receipt_parse_job_id=payload.receipt_parse_job_id,
    )
    if attachment_id is not None:
        existing_draft = db.scalar(
            select(ExpenseDraft)
            .where(ExpenseDraft.ledger_id == ledger_id, ExpenseDraft.attachment_id == attachment_id)
            .order_by(ExpenseDraft.updated_at.desc(), ExpenseDraft.id.desc())
        )
        if existing_draft is not None:
            existing_draft.receipt_parse_job_id = receipt_parse_job_id
            existing_draft.payload_json = _normalize_payload_json(
                payload.payload_json,
                attachment_id=attachment_id,
                receipt_parse_job_id=receipt_parse_job_id,
            )
            existing_draft.updated_at = utcnow()
            db.commit()
            db.refresh(existing_draft)
            return existing_draft
    now = utcnow()
    draft = ExpenseDraft(
        ledger_id=ledger_id,
        attachment_id=attachment_id,
        receipt_parse_job_id=receipt_parse_job_id,
        payload_json=_normalize_payload_json(
            payload.payload_json,
            attachment_id=attachment_id,
            receipt_parse_job_id=receipt_parse_job_id,
        ),
        created_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    db.commit()
    db.refresh(draft)
    return draft


def update_expense_draft(db: Session, ledger_id: int, draft_id: int, payload: ExpenseDraftUpsert) -> ExpenseDraft:
    draft = get_expense_draft(db, ledger_id, draft_id)
    attachment_id, receipt_parse_job_id = _validate_references(
        db,
        ledger_id,
        attachment_id=payload.attachment_id,
        receipt_parse_job_id=payload.receipt_parse_job_id,
    )
    draft.attachment_id = attachment_id
    draft.receipt_parse_job_id = receipt_parse_job_id
    draft.payload_json = _normalize_payload_json(
        payload.payload_json,
        attachment_id=attachment_id,
        receipt_parse_job_id=receipt_parse_job_id,
    )
    draft.updated_at = utcnow()
    db.commit()
    db.refresh(draft)
    return draft


def delete_expense_draft(
    db: Session,
    ledger_id: int,
    draft_id: int,
    *,
    delete_attachment_file: bool = True,
) -> None:
    draft = get_expense_draft(db, ledger_id, draft_id)
    attachment_id = draft.attachment_id
    db.delete(draft)
    db.commit()

    if delete_attachment_file and attachment_id is not None:
        from backend.app.services.receipt_service import delete_attachment

        attachment = db.get(Attachment, attachment_id)
        if attachment and attachment.ledger_id == ledger_id and attachment.expense_id is None:
            delete_attachment(db, ledger_id, attachment_id)


def clear_attachment_from_drafts(db: Session, ledger_id: int, attachment_id: int) -> None:
    drafts = list(
        db.scalars(
            select(ExpenseDraft).where(
                ExpenseDraft.ledger_id == ledger_id,
                ExpenseDraft.attachment_id == attachment_id,
            )
        )
    )
    if not drafts:
        return

    parse_job_ids = {
        job_id
        for job_id in (
            db.scalars(
                select(ReceiptParseJob.id).where(
                    ReceiptParseJob.ledger_id == ledger_id,
                    ReceiptParseJob.attachment_id == attachment_id,
                )
            )
        )
    }
    now = utcnow()
    for draft in drafts:
        draft.attachment_id = None
        if draft.receipt_parse_job_id in parse_job_ids:
            draft.receipt_parse_job_id = None
        if draft.payload_json is not None:
            draft.payload_json = _normalize_payload_json(
                draft.payload_json,
                attachment_id=None,
                receipt_parse_job_id=draft.receipt_parse_job_id,
            )
        draft.updated_at = now
    db.commit()


def delete_expense_draft_if_exists(db: Session, ledger_id: int, draft_id: int | None) -> None:
    if draft_id is None:
        return
    draft = db.scalar(
        select(ExpenseDraft).where(ExpenseDraft.ledger_id == ledger_id, ExpenseDraft.id == draft_id)
    )
    if draft is None:
        return
    db.delete(draft)
    db.commit()


def cleanup_expired_expense_drafts(db: Session) -> int:
    ledgers = list(
        db.execute(
            select(Ledger.id, Ledger.draft_expiry_hours).where(Ledger.draft_auto_cleanup_enabled.is_(True))
        ).all()
    )
    now = utcnow()
    removed = 0

    for ledger_id, draft_expiry_hours in ledgers:
        cutoff = now - timedelta(hours=draft_expiry_hours)
        expired_draft_ids = list(
            db.scalars(
                select(ExpenseDraft.id)
                .where(ExpenseDraft.ledger_id == ledger_id, ExpenseDraft.updated_at < cutoff)
                .order_by(ExpenseDraft.updated_at.asc(), ExpenseDraft.id.asc())
            )
        )
        for draft_id in expired_draft_ids:
            delete_expense_draft(db, ledger_id, draft_id, delete_attachment_file=True)
            removed += 1

    return removed
