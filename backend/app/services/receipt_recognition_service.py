from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from backend.app.plugins.contracts import CapabilityProvider
from backend.app.plugins.manager import plugin_manager
from backend.app.plugins.receipt_recognition import (
    RECEIPT_RECOGNIZER_CAPABILITY,
    ReceiptRecognitionError,
    ReceiptRecognitionRequest,
    ReceiptRecognitionResult,
    ReceiptRecognizer,
)


logger = logging.getLogger(__name__)


def recognize_receipt(file_path: Path, mime_type: str, file_name: str) -> ReceiptRecognitionResult:
    provider = _select_recognizer()
    if provider is None:
        raise ReceiptRecognitionError("error.receipt.recognizer_unavailable")

    request = ReceiptRecognitionRequest(file_path=file_path, mime_type=mime_type, file_name=file_name)
    try:
        result = provider.instance.recognize_receipt(request)
    except ReceiptRecognitionError:
        raise
    except Exception as exc:
        logger.exception("Receipt recognizer %s failed", provider.plugin_id)
        raise ReceiptRecognitionError("error.receipt.parse_failed") from exc

    if not isinstance(result, ReceiptRecognitionResult):
        logger.error("Receipt recognizer %s returned an invalid result type", provider.plugin_id)
        raise ReceiptRecognitionError("error.receipt.parse_failed")
    return result


def refresh_parsed_result(parsed_result: dict[str, Any]) -> dict[str, Any]:
    """Let the active recognizer normalize edited results without blocking edits if it is unavailable."""
    provider = _select_recognizer()
    if provider is None:
        return dict(parsed_result)

    try:
        refreshed = provider.instance.refresh_parsed_result(dict(parsed_result))
    except Exception:
        logger.exception("Receipt recognizer %s failed to refresh an edited result", provider.plugin_id)
        return dict(parsed_result)
    if not isinstance(refreshed, dict):
        logger.error("Receipt recognizer %s returned an invalid refreshed result", provider.plugin_id)
        return dict(parsed_result)
    return refreshed


def _select_recognizer() -> CapabilityProvider | None:
    providers = [
        provider
        for provider in plugin_manager.get_capability_provider_records(RECEIPT_RECOGNIZER_CAPABILITY)
        if isinstance(provider.instance, ReceiptRecognizer)
    ]
    if not providers:
        return None

    return min(
        providers,
        key=lambda provider: (
            -_provider_priority(provider),
            provider.plugin_id,
        ),
    )


def _provider_priority(provider: CapabilityProvider) -> int:
    value = getattr(provider.instance, "receipt_recognizer_priority", 0)
    return value if isinstance(value, int) else 0
