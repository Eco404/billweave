from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.security import utcnow
from backend.app.models.attachment import ReceiptParseJob, ReceiptParseResultVersion
from backend.app.models.enums import ReceiptJobStatus
from backend.app.models.expense import Expense
from backend.app.models.expense_draft import ExpenseDraft
from backend.app.models.model_provider import SystemSetting
from backend.app.models.user import User
from backend.app.schemas.system_maintenance import (
    ReceiptMaintenanceCleanupResult,
    ReceiptMaintenanceSettings,
)


RESULT_VERSION_RETENTION_KEY = "receipt.result_version_retention_count"
FAILED_JOB_RETENTION_DAYS_KEY = "receipt.failed_job_retention_days"


def get_receipt_maintenance_settings(db: Session) -> ReceiptMaintenanceSettings:
    values = {
        record.key: record.value_json
        for record in db.scalars(
            select(SystemSetting).where(
                SystemSetting.key.in_([RESULT_VERSION_RETENTION_KEY, FAILED_JOB_RETENTION_DAYS_KEY])
            )
        ).all()
    }
    return ReceiptMaintenanceSettings(
        result_version_retention_count=_setting_int(values.get(RESULT_VERSION_RETENTION_KEY), 20),
        failed_job_retention_days=_setting_int(values.get(FAILED_JOB_RETENTION_DAYS_KEY), 30),
    )


def update_receipt_maintenance_settings(
    db: Session,
    actor: User,
    payload: ReceiptMaintenanceSettings,
) -> ReceiptMaintenanceSettings:
    now = utcnow()
    for key, value in (
        (RESULT_VERSION_RETENTION_KEY, payload.result_version_retention_count),
        (FAILED_JOB_RETENTION_DAYS_KEY, payload.failed_job_retention_days),
    ):
        record = db.get(SystemSetting, key)
        if record is None:
            record = SystemSetting(key=key, value_json=value, updated_by_user_id=actor.id, updated_at=now)
            db.add(record)
        else:
            record.value_json = value
            record.updated_by_user_id = actor.id
            record.updated_at = now
    db.commit()
    return payload


def cleanup_receipt_history(db: Session) -> ReceiptMaintenanceCleanupResult:
    settings = get_receipt_maintenance_settings(db)
    removed_versions = _prune_result_versions(db, settings.result_version_retention_count)
    removed_jobs = _remove_expired_failed_jobs(db, settings.failed_job_retention_days)
    db.commit()
    return ReceiptMaintenanceCleanupResult(
        removed_result_versions=removed_versions,
        removed_failed_jobs=removed_jobs,
    )


def _prune_result_versions(db: Session, retention_count: int) -> int:
    versions = db.scalars(
        select(ReceiptParseResultVersion).order_by(
            ReceiptParseResultVersion.receipt_parse_job_id,
            ReceiptParseResultVersion.version_number.desc(),
        )
    ).all()
    seen: dict[int, int] = {}
    removed = 0
    for version in versions:
        count = seen.get(version.receipt_parse_job_id, 0) + 1
        seen[version.receipt_parse_job_id] = count
        if count > retention_count:
            db.delete(version)
            removed += 1
    return removed


def _remove_expired_failed_jobs(db: Session, retention_days: int) -> int:
    cutoff = utcnow() - timedelta(days=retention_days)
    expense_job_ids = select(Expense.receipt_parse_job_id).where(Expense.receipt_parse_job_id.is_not(None))
    draft_job_ids = select(ExpenseDraft.receipt_parse_job_id).where(ExpenseDraft.receipt_parse_job_id.is_not(None))
    jobs = db.scalars(
        select(ReceiptParseJob).where(
            ReceiptParseJob.status == ReceiptJobStatus.FAILED,
            ReceiptParseJob.finished_at.is_not(None),
            ReceiptParseJob.finished_at < cutoff,
            ReceiptParseJob.id.not_in(expense_job_ids),
            ReceiptParseJob.id.not_in(draft_job_ids),
        )
    ).all()
    for job in jobs:
        db.delete(job)
    return len(jobs)


def _setting_int(value: object, default: int) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else default
