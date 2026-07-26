from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import FileResponse

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_attachment, serialize_attachment_upload, serialize_receipt_job
from backend.app.core.messages import build_message, raise_app_error
from backend.app.models.enums import AccessRole, ReceiptJobStatus
from backend.app.schemas.receipt import AttachmentDeleteResponse, AttachmentRead, AttachmentUploadResponse, ReceiptJobRead
from backend.app.services.access_service import require_ledger_role
from backend.app.services.file_service import absolute_storage_path
from backend.app.services.receipt_service import (
    assert_attachment_write_permission,
    delete_attachment,
    get_attachment,
    list_attachments,
    parse_attachment,
    upload_attachment,
)
from backend.app.tasks.scheduler import wake_receipt_job_poll

router = APIRouter()


@router.get("", response_model=list[AttachmentRead])
def get_attachments(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[AttachmentRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [serialize_attachment(item) for item in list_attachments(db, ledger_id)]


@router.post("", response_model=AttachmentUploadResponse)
def post_attachment(ledger_id: int, db: DBSession, current_user: CurrentUser, file: UploadFile = File(...)) -> AttachmentUploadResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    attachment, job = upload_attachment(db, ledger_id, current_user.id, file)
    return serialize_attachment_upload(attachment, job)


@router.post("/{attachment_id}/parse", response_model=ReceiptJobRead)
def parse_attachment_route(
    ledger_id: int,
    attachment_id: int,
    db: DBSession,
    current_user: CurrentUser,
    provider_plugin_id: str | None = Query(default=None, max_length=64),
    model_profile_id: int | None = Query(default=None, gt=0),
    force: bool = Query(default=False),
    accepted_disclosure_id: list[str] = Query(default=[]),
) -> ReceiptJobRead:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    attachment = get_attachment(db, ledger_id, attachment_id)
    assert_attachment_write_permission(db, attachment, actor_user_id=current_user.id, actor_role=actual_role)
    job = parse_attachment(
        db,
        ledger_id,
        attachment_id,
        provider_plugin_id=provider_plugin_id,
        requested_by_user_id=current_user.id,
        model_profile_id=model_profile_id,
        force=force,
        accepted_disclosure_ids=accepted_disclosure_id,
    )
    if job.status == ReceiptJobStatus.QUEUED:
        wake_receipt_job_poll()
    return serialize_receipt_job(job)


@router.get("/{attachment_id}/file")
def get_attachment_file(ledger_id: int, attachment_id: int, db: DBSession, current_user: CurrentUser) -> FileResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    attachment = get_attachment(db, ledger_id, attachment_id)
    file_path = absolute_storage_path(attachment.file_path)
    if not file_path.exists():
        raise_app_error(404, "error.receipt.file_missing")
    return FileResponse(
        file_path,
        filename=attachment.file_name,
        media_type=attachment.mime_type,
        content_disposition_type="inline",
    )


@router.delete("/{attachment_id}", response_model=AttachmentDeleteResponse)
def remove_attachment(ledger_id: int, attachment_id: int, db: DBSession, current_user: CurrentUser) -> AttachmentDeleteResponse:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    attachment = get_attachment(db, ledger_id, attachment_id)
    assert_attachment_write_permission(db, attachment, actor_user_id=current_user.id, actor_role=actual_role)
    delete_attachment(db, ledger_id, attachment_id)
    return AttachmentDeleteResponse(message=build_message("message.receipt.deleted"))
