from datetime import datetime, timezone

from apscheduler.jobstores.base import JobLookupError
from apscheduler.schedulers.background import BackgroundScheduler

from backend.app.core.config import get_settings
from backend.app.core.database import SessionLocal
from backend.app.services.auth_service import cleanup_expired_sessions
from backend.app.services.expense_draft_service import cleanup_expired_expense_drafts
from backend.app.services.receipt_service import cleanup_unbound_attachments, process_queued_jobs
from backend.app.services.system_maintenance_service import cleanup_receipt_history
from backend.app.services.settlement_service import generate_due_draft_batches

_scheduler: BackgroundScheduler | None = None


def run_receipt_job_poll() -> None:
    with SessionLocal() as db:
        process_queued_jobs(db)


def run_receipt_maintenance_poll() -> None:
    with SessionLocal() as db:
        cleanup_expired_expense_drafts(db)
        cleanup_unbound_attachments(db)
        cleanup_receipt_history(db)


def run_settlement_poll() -> None:
    with SessionLocal() as db:
        generate_due_draft_batches(db)


def run_session_cleanup_poll() -> None:
    with SessionLocal() as db:
        cleanup_expired_sessions(db)


def start_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        return
    settings = get_settings()
    if not settings.scheduler_enabled:
        return
    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(run_receipt_job_poll, "interval", seconds=settings.receipt_poll_seconds, id="receipt-poll", replace_existing=True)
    scheduler.add_job(
        run_receipt_maintenance_poll,
        "interval",
        seconds=settings.receipt_maintenance_poll_seconds,
        id="receipt-maintenance-poll",
        replace_existing=True,
    )
    scheduler.add_job(run_settlement_poll, "interval", seconds=settings.settlement_poll_seconds, id="settlement-poll", replace_existing=True)
    scheduler.add_job(
        run_session_cleanup_poll,
        "interval",
        seconds=settings.session_cleanup_poll_seconds,
        id="session-cleanup-poll",
        replace_existing=True,
    )
    scheduler.start()
    _scheduler = scheduler


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None


def wake_receipt_job_poll() -> bool:
    """Run the receipt worker promptly while retaining interval polling as recovery."""
    scheduler = _scheduler
    if scheduler is None:
        return False
    try:
        scheduler.modify_job("receipt-poll", next_run_time=datetime.now(timezone.utc))
    except JobLookupError:
        return False
    return True
