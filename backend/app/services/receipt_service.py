from datetime import timedelta
from pathlib import Path

from fastapi import UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.messages import raise_app_error
from backend.app.core.security import utcnow
from backend.app.models.attachment import Attachment, ReceiptParseJob
from backend.app.models.enums import AccessRole, ExpenseSourceType, ReceiptJobStatus
from backend.app.models.expense import Expense
from backend.app.models.expense_draft import ExpenseDraft
from backend.app.plugins.receipt_recognition import ReceiptRecognitionError
from backend.app.services.expense_draft_service import clear_attachment_from_drafts
from backend.app.services.file_service import absolute_storage_path, delete_storage_file, save_receipt_upload
from backend.app.services.receipt_recognition_service import (
    list_receipt_recognizers,
    recognize_receipt,
    refresh_parsed_result,
    resolve_receipt_recognizer,
)


UNBOUND_ATTACHMENT_TTL_HOURS = 24
ALLOWED_RECEIPT_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"}


def _validate_upload_file(upload: UploadFile) -> None:
    content_type = (upload.content_type or "").lower()
    extension = Path(upload.filename or "").suffix.lower()
    is_pdf = content_type == "application/pdf" or extension == ".pdf"
    is_image = content_type.startswith("image/") or extension in (ALLOWED_RECEIPT_EXTENSIONS - {".pdf"})

    if not (is_pdf or is_image):
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.receipt.upload.unsupported_file_type")


def upload_attachment(
    db: Session,
    ledger_id: int,
    uploaded_by_user_id: int,
    upload: UploadFile,
) -> tuple[Attachment, ReceiptParseJob | None]:
    if not upload.filename:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.receipt.upload.filename_required")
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
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.receipt.not_found")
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
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.receipt.editor_must_own_expense")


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
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.receipt.job_not_found")
    return job


def _create_receipt_job(
    db: Session,
    ledger_id: int,
    attachment_id: int,
    *,
    status_value: ReceiptJobStatus,
    provider_plugin_id: str | None,
) -> ReceiptParseJob:
    now = utcnow()
    job = ReceiptParseJob(
        ledger_id=ledger_id,
        attachment_id=attachment_id,
        status=status_value,
        provider_plugin_id=provider_plugin_id,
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
        provider = resolve_receipt_recognizer(job.provider_plugin_id)
        job.provider_plugin_id = provider.plugin_id
        db.commit()
        db.refresh(job)
        result = recognize_receipt(
            provider,
            absolute_storage_path(attachment.file_path),
            attachment.mime_type,
            attachment.file_name,
        )
        job.status = ReceiptJobStatus.DONE
        job.raw_text = result.raw_text
        job.parsed_result_json = result.parsed_result
        job.error_message = None
        job.finished_at = utcnow()
        job.updated_at = utcnow()
        db.commit()
        db.refresh(job)
        return job
    except ReceiptRecognitionError as exc:
        error_code = exc.code
    except Exception:
        error_code = "error.receipt.parse_failed"

    job.status = ReceiptJobStatus.FAILED
    job.error_message = error_code
    job.finished_at = utcnow()
    job.updated_at = utcnow()
    db.commit()
    db.refresh(job)
    return job


def _latest_attachment_job(attachment: Attachment) -> ReceiptParseJob | None:
    if not attachment.parse_jobs:
        return None
    return max(attachment.parse_jobs, key=lambda item: (item.created_at, item.id))


def parse_attachment(
    db: Session,
    ledger_id: int,
    attachment_id: int,
    *,
    provider_plugin_id: str | None = None,
    force: bool = False,
) -> ReceiptParseJob:
    attachment = get_attachment(db, ledger_id, attachment_id)
    latest_job = _latest_attachment_job(attachment)

    if not force and latest_job and latest_job.status == ReceiptJobStatus.DONE:
        return latest_job

    if (
        not force
        and provider_plugin_id is None
        and latest_job
        and latest_job.status == ReceiptJobStatus.FAILED
        and latest_job.error_message == "error.receipt.recognizer_unavailable"
        and not list_receipt_recognizers()
    ):
        return latest_job

    job = _create_receipt_job(
        db,
        ledger_id,
        attachment.id,
        status_value=ReceiptJobStatus.QUEUED,
        provider_plugin_id=provider_plugin_id,
    )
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
    return parse_attachment(
        db,
        ledger_id,
        job.attachment_id,
        provider_plugin_id=job.provider_plugin_id,
        force=True,
    )


def update_receipt_job_result(
    db: Session,
    ledger_id: int,
    job_id: int,
    parsed_result_json: dict,
) -> ReceiptParseJob:
    job = get_receipt_job(db, ledger_id, job_id)
    if job.status != ReceiptJobStatus.DONE:
        raise_app_error(status.HTTP_409_CONFLICT, "error.receipt.job_not_done")

    job.parsed_result_json = refresh_parsed_result(parsed_result_json, job.provider_plugin_id)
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
