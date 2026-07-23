from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, runtime_checkable


RECEIPT_RECOGNIZER_CAPABILITY = "receipt.recognizer"


class ReceiptRecognitionError(RuntimeError):
    """A user-facing failure raised by a receipt recognizer plugin."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class ReceiptRecognitionRequest:
    file_path: Path
    mime_type: str
    file_name: str
    requesting_user_id: int
    model_profile_id: int | None = None
    attachment_id: int | None = None
    job_id: int | None = None


@dataclass(frozen=True)
class ReceiptRecognitionResult:
    raw_text: str
    parsed_result: dict[str, Any]


@runtime_checkable
class ReceiptRecognizer(Protocol):
    """Capability contract implemented by trusted receipt recognition plugins."""

    def recognize_receipt(self, request: ReceiptRecognitionRequest) -> ReceiptRecognitionResult:
        ...

    def refresh_parsed_result(self, parsed_result: dict[str, Any]) -> dict[str, Any]:
        ...
