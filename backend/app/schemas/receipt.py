from datetime import datetime
from typing import Any

from backend.app.models.enums import ReceiptJobStatus
from backend.app.schemas.common import APIModel, MessageDescriptor


class AttachmentRead(APIModel):
    id: int
    ledger_id: int
    expense_id: int | None = None
    file_name: str
    stored_name: str
    mime_type: str
    file_path: str
    file_size: int
    uploaded_by_user_id: int
    created_at: datetime


class ReceiptJobRead(APIModel):
    id: int
    ledger_id: int
    attachment_id: int
    status: ReceiptJobStatus
    raw_text: str | None = None
    parsed_result_json: dict[str, Any] | None = None
    error: MessageDescriptor | None = None
    provider_plugin_id: str | None = None
    requested_by_user_id: int
    model_profile_id: int | None = None
    created_at: datetime
    updated_at: datetime
    finished_at: datetime | None = None


class ReceiptJobUpdate(APIModel):
    parsed_result_json: dict[str, Any]


class ReceiptResultVersionRead(APIModel):
    id: int
    receipt_parse_job_id: int
    version_number: int
    result_kind: str
    result_json: dict[str, Any]
    provider_plugin_id: str | None = None
    provider_plugin_version: str | None = None
    model_profile_id: int | None = None
    model_profile_revision: int | None = None
    created_by_user_id: int
    created_at: datetime


class AttachmentUploadResponse(APIModel):
    attachment: AttachmentRead
    receipt_job: ReceiptJobRead | None = None


class AttachmentDeleteResponse(APIModel):
    message: MessageDescriptor
