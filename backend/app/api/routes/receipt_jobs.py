from fastapi import APIRouter, Query

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_receipt_job
from backend.app.models.enums import AccessRole, ReceiptJobStatus
from backend.app.schemas.receipt import ReceiptJobRead, ReceiptJobUpdate, ReceiptResultVersionRead
from backend.app.services.access_service import require_ledger_role
from backend.app.services.receipt_service import (
    assert_attachment_write_permission,
    get_attachment,
    get_receipt_job,
    list_receipt_jobs,
    list_receipt_result_versions,
    retry_receipt_job,
    update_receipt_job_result,
)
from backend.app.tasks.scheduler import wake_receipt_job_poll

router = APIRouter()


@router.get("", response_model=list[ReceiptJobRead])
def get_jobs(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[ReceiptJobRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [serialize_receipt_job(item) for item in list_receipt_jobs(db, ledger_id)]


@router.get("/{job_id}", response_model=ReceiptJobRead)
def get_job(ledger_id: int, job_id: int, db: DBSession, current_user: CurrentUser) -> ReceiptJobRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return serialize_receipt_job(get_receipt_job(db, ledger_id, job_id))


@router.post("/{job_id}/retry", response_model=ReceiptJobRead)
def retry_job(
    ledger_id: int,
    job_id: int,
    db: DBSession,
    current_user: CurrentUser,
    accepted_disclosure_id: list[str] = Query(default=[]),
) -> ReceiptJobRead:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    previous_job = get_receipt_job(db, ledger_id, job_id)
    attachment = get_attachment(db, ledger_id, previous_job.attachment_id)
    assert_attachment_write_permission(db, attachment, actor_user_id=current_user.id, actor_role=actual_role)
    job = retry_receipt_job(
        db,
        ledger_id,
        job_id,
        requested_by_user_id=current_user.id,
        accepted_disclosure_ids=accepted_disclosure_id,
    )
    if job.status == ReceiptJobStatus.QUEUED:
        wake_receipt_job_poll()
    return serialize_receipt_job(job)


@router.patch("/{job_id}", response_model=ReceiptJobRead)
def patch_job(
    ledger_id: int,
    job_id: int,
    payload: ReceiptJobUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> ReceiptJobRead:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    job = get_receipt_job(db, ledger_id, job_id)
    attachment = get_attachment(db, ledger_id, job.attachment_id)
    assert_attachment_write_permission(db, attachment, actor_user_id=current_user.id, actor_role=actual_role)
    return serialize_receipt_job(
        update_receipt_job_result(
            db,
            ledger_id,
            job_id,
            payload.parsed_result_json,
            updated_by_user_id=current_user.id,
        )
    )


@router.get("/{job_id}/versions", response_model=list[ReceiptResultVersionRead])
def get_receipt_job_versions(
    ledger_id: int,
    job_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> list[ReceiptResultVersionRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [ReceiptResultVersionRead.model_validate(item) for item in list_receipt_result_versions(db, ledger_id, job_id)]
