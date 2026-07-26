from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, TypedDict, runtime_checkable


RECEIPT_RECOGNIZER_CAPABILITY = "receipt.recognizer"
RECEIPT_RESULT_SCHEMA_VERSION = "receipt.parse_result.v2"


class ReceiptItemV1(TypedDict, total=False):
    item_id: str
    raw_text: str
    name: str
    inferred_name: str | None
    amount_cents: int
    kind: str
    detail: str | None
    confidence: float | None
    search_query: str | None
    parent_item_id: str | None
    default_selected: bool


class ReceiptParsedResultV1(TypedDict, total=False):
    schema_version: str
    merchant_candidate: str | None
    date_candidate: str | None
    total_amount_candidate: float | None
    currency_candidate: str | None
    items: list[ReceiptItemV1]
    ignored_lines: list[str]
    warnings: list[str | dict[str, Any]]


class ReceiptRecognitionError(RuntimeError):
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
    parsed_result: ReceiptParsedResultV1 | dict[str, Any]


@runtime_checkable
class ReceiptRecognizerV1(Protocol):
    def recognize_receipt(self, request: ReceiptRecognitionRequest) -> ReceiptRecognitionResult:
        ...

    def refresh_parsed_result(self, parsed_result: dict[str, Any]) -> dict[str, Any]:
        ...


ReceiptRecognizer = ReceiptRecognizerV1
