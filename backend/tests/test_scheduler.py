from datetime import datetime

from backend.app.tasks import scheduler as scheduler_module


class _FakeScheduler:
    def __init__(self) -> None:
        self.job_id: str | None = None
        self.next_run_time: datetime | None = None

    def modify_job(self, job_id: str, *, next_run_time: datetime) -> None:
        self.job_id = job_id
        self.next_run_time = next_run_time


def test_wake_receipt_job_poll_runs_the_worker_promptly(monkeypatch) -> None:
    scheduler = _FakeScheduler()
    monkeypatch.setattr(scheduler_module, "_scheduler", scheduler)

    assert scheduler_module.wake_receipt_job_poll() is True
    assert scheduler.job_id == "receipt-poll"
    assert scheduler.next_run_time is not None
    assert scheduler.next_run_time.tzinfo is not None


def test_wake_receipt_job_poll_is_a_noop_when_scheduler_is_disabled(monkeypatch) -> None:
    monkeypatch.setattr(scheduler_module, "_scheduler", None)

    assert scheduler_module.wake_receipt_job_poll() is False
