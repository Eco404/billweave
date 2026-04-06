from datetime import datetime
from typing import Any

from backend.app.schemas.common import APIModel


class ExpenseDraftUpsert(APIModel):
    attachment_id: int | None = None
    receipt_parse_job_id: int | None = None
    payload_json: dict[str, Any] | None = None


class ExpenseDraftRead(APIModel):
    id: int
    ledger_id: int
    attachment_id: int | None = None
    receipt_parse_job_id: int | None = None
    payload_json: dict[str, Any] | None = None
    created_by_user_id: int
    created_at: datetime
    updated_at: datetime
