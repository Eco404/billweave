from datetime import timedelta
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import utcnow
from backend.app.models.attachment import Attachment, ReceiptParseJob
from backend.app.models.enums import AccessRole, ExpenseSourceType, ReceiptJobStatus
from backend.app.models.expense import Expense
from backend.app.models.expense_draft import ExpenseDraft
from backend.app.services.expense_draft_service import clear_attachment_from_drafts
from backend.app.services.file_service import absolute_storage_path, delete_storage_file, save_receipt_upload
from backend.app.services.parse_service import parse_receipt_file, refresh_parsed_result_warnings


UNBOUND_ATTACHMENT_TTL_HOURS = 24
ALLOWED_RECEIPT_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"}


def _validate_upload_file(upload: UploadFile) -> None:
    content_type = (upload.content_type or "").lower()
    extension = Path(upload.filename or "").suffix.lower()
    is_pdf = content_type == "application/pdf" or extension == ".pdf"
    is_image = content_type.startswith("image/") or extension in (ALLOWED_RECEIPT_EXTENSIONS - {".pdf"})

    if not (is_pdf or is_image):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="仅支持上传 PDF 或图片类型的票据文件。",
        )


def upload_attachment(
    db: Session,
    ledger_id: int,
    uploaded_by_user_id: int,
    upload: UploadFile,
) -> tuple[Attachment, ReceiptParseJob | None]:
    if not upload.filename:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="上传文件必须包含文件名。")
    _validate_upload_file(upload)
    relative_path, stored_name, file_size = save_receipt_upload(ledger_id, upload)
    now = utcnow()
    attachment = Attachment(
        ledger_id=ledger_id,
        file_name=upload.filename,
        stored_name=stored_name,
        mime_type=upload.content_type or "application/octet-stream",
        file_path=relative_path,
        file_size=file_size,
        uploaded_by_user_id=uploaded_by_user_id,
        created_at=now,
    )
    db.add(attachment)
    db.commit()
    db.refresh(attachment)
    return attachment, None


def list_attachments(db: Session, ledger_id: int) -> list[Attachment]:
    return list(
        db.scalars(
            select(Attachment)
            .options(selectinload(Attachment.parse_jobs))
            .where(Attachment.ledger_id == ledger_id)
            .order_by(Attachment.created_at.desc())
        )
    )


def get_attachment(db: Session, ledger_id: int, attachment_id: int) -> Attachment:
    attachment = db.scalar(
        select(Attachment)
        .options(selectinload(Attachment.parse_jobs))
        .where(Attachment.id == attachment_id, Attachment.ledger_id == ledger_id)
    )
    if not attachment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="票据不存在。")
    return attachment


def assert_attachment_write_permission(
    db: Session,
    attachment: Attachment,
    *,
    actor_user_id: int,
    actor_role: AccessRole,
) -> None:
    if actor_role != AccessRole.EDITOR or attachment.expense_id is None:
        return

    created_by_user_id = db.scalar(select(Expense.created_by_user_id).where(Expense.id == attachment.expense_id))
    if created_by_user_id is None:
        return
    if created_by_user_id != actor_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Editors can only modify attachments bound to expenses they created.",
        )


def list_receipt_jobs(db: Session, ledger_id: int) -> list[ReceiptParseJob]:
    return list(
        db.scalars(
            select(ReceiptParseJob)
            .where(ReceiptParseJob.ledger_id == ledger_id)
            .order_by(ReceiptParseJob.created_at.desc())
        )
    )


def get_receipt_job(db: Session, ledger_id: int, job_id: int) -> ReceiptParseJob:
    job = db.scalar(select(ReceiptParseJob).where(ReceiptParseJob.id == job_id, ReceiptParseJob.ledger_id == ledger_id))
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="票据解析任务不存在。")
    return job


def _create_receipt_job(db: Session, ledger_id: int, attachment_id: int, *, status_value: ReceiptJobStatus) -> ReceiptParseJob:
    now = utcnow()
    job = ReceiptParseJob(
        ledger_id=ledger_id,
        attachment_id=attachment_id,
        status=status_value,
        created_at=now,
        updated_at=now,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def _process_receipt_job(db: Session, job: ReceiptParseJob, attachment: Attachment) -> ReceiptParseJob:
    job.status = ReceiptJobStatus.PROCESSING
    job.updated_at = utcnow()
    db.commit()
    db.refresh(job)
    try:
        raw_text, parsed = parse_receipt_file(absolute_storage_path(attachment.file_path), attachment.mime_type)
        job.status = ReceiptJobStatus.DONE
        job.raw_text = raw_text
        job.parsed_result_json = parsed
        job.error_message = None
        job.finished_at = utcnow()
        job.updated_at = utcnow()
        db.commit()
        db.refresh(job)
        return job
    except Exception as exc:
        job.status = ReceiptJobStatus.FAILED
        job.error_message = str(exc)
        job.finished_at = utcnow()
        job.updated_at = utcnow()
        db.commit()
        db.refresh(job)
        return job


def _latest_attachment_job(attachment: Attachment) -> ReceiptParseJob | None:
    if not attachment.parse_jobs:
        return None
    return max(attachment.parse_jobs, key=lambda item: (item.created_at, item.id))


def parse_attachment(db: Session, ledger_id: int, attachment_id: int, *, force: bool = False) -> ReceiptParseJob:
    attachment = get_attachment(db, ledger_id, attachment_id)
    latest_job = _latest_attachment_job(attachment)

    if not force and latest_job and latest_job.status == ReceiptJobStatus.DONE:
        return latest_job

    job = _create_receipt_job(db, ledger_id, attachment.id, status_value=ReceiptJobStatus.QUEUED)
    return _process_receipt_job(db, job, attachment)


def delete_attachment(db: Session, ledger_id: int, attachment_id: int) -> None:
    attachment = get_attachment(db, ledger_id, attachment_id)
    parse_job_ids = [job.id for job in attachment.parse_jobs]
    if parse_job_ids:
        expenses = list(db.scalars(select(Expense).where(Expense.receipt_parse_job_id.in_(parse_job_ids))))
        for expense in expenses:
            expense.receipt_parse_job_id = None
            if expense.source_type == ExpenseSourceType.RECEIPT_ASSISTED:
                expense.source_type = ExpenseSourceType.MANUAL
    clear_attachment_from_drafts(db, ledger_id, attachment_id)
    db.delete(attachment)
    db.commit()
    delete_storage_file(attachment.file_path)


def retry_receipt_job(db: Session, ledger_id: int, job_id: int) -> ReceiptParseJob:
    job = get_receipt_job(db, ledger_id, job_id)
    return parse_attachment(db, ledger_id, job.attachment_id, force=True)


def update_receipt_job_result(
    db: Session,
    ledger_id: int,
    job_id: int,
    parsed_result_json: dict,
) -> ReceiptParseJob:
    job = get_receipt_job(db, ledger_id, job_id)
    if job.status != ReceiptJobStatus.DONE:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="只有已完成解析的票据才可以更新解析结果。",
        )

    job.parsed_result_json = refresh_parsed_result_warnings(parsed_result_json)
    job.updated_at = utcnow()
    db.commit()
    db.refresh(job)
    return job


def process_queued_jobs(db: Session, limit: int = 5) -> int:
    jobs = list(
        db.scalars(
            select(ReceiptParseJob)
            .where(ReceiptParseJob.status == ReceiptJobStatus.QUEUED)
            .order_by(ReceiptParseJob.created_at.asc())
            .limit(limit)
        )
    )
    processed = 0
    for job in jobs:
        attachment = db.get(Attachment, job.attachment_id)
        if attachment is None:
            continue
        _process_receipt_job(db, job, attachment)
        processed += 1
    return processed


def cleanup_unbound_attachments(db: Session, ttl_hours: int = UNBOUND_ATTACHMENT_TTL_HOURS) -> int:
    cutoff = utcnow() - timedelta(hours=ttl_hours)
    draft_attachment_ids = select(ExpenseDraft.attachment_id).where(ExpenseDraft.attachment_id.is_not(None))
    attachments = list(
        db.scalars(
            select(Attachment)
            .where(
                Attachment.expense_id.is_(None),
                Attachment.created_at < cutoff,
                Attachment.id.not_in(draft_attachment_ids),
            )
            .order_by(Attachment.created_at.asc())
        )
    )
    removed = 0
    for attachment in attachments:
        file_path = attachment.file_path
        db.delete(attachment)
        db.commit()
        delete_storage_file(file_path)
        removed += 1
    return removed
