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


def recognize_receipt(
    provider: CapabilityProvider,
    file_path: Path,
    mime_type: str,
    file_name: str,
    *,
    requesting_user_id: int,
    model_profile_id: int | None = None,
    attachment_id: int | None = None,
    job_id: int | None = None,
) -> ReceiptRecognitionResult:
    request = ReceiptRecognitionRequest(
        file_path=file_path,
        mime_type=mime_type,
        file_name=file_name,
        requesting_user_id=requesting_user_id,
        model_profile_id=model_profile_id,
        attachment_id=attachment_id,
        job_id=job_id,
    )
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


def refresh_parsed_result(parsed_result: dict[str, Any], provider_plugin_id: str | None) -> dict[str, Any]:
    """Let the active recognizer normalize edited results without blocking edits if it is unavailable."""
    try:
        provider = resolve_receipt_recognizer(provider_plugin_id)
    except ReceiptRecognitionError:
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


def list_receipt_recognizers() -> tuple[CapabilityProvider, ...]:
    return tuple(
        sorted(
            (
                provider
                for provider in plugin_manager.get_capability_provider_records(RECEIPT_RECOGNIZER_CAPABILITY)
                if isinstance(provider.instance, ReceiptRecognizer)
            ),
            key=lambda provider: provider.plugin_id,
        )
    )


def get_receipt_recognizer_runtime_metadata(
    provider: CapabilityProvider,
    requesting_user_id: int,
) -> dict[str, Any]:
    method = getattr(provider.instance, "get_runtime_metadata", None)
    if not callable(method):
        return {}
    try:
        metadata = method(requesting_user_id)
    except Exception:
        logger.exception("Receipt recognizer %s failed to provide runtime metadata", provider.plugin_id)
        return {}
    return metadata if isinstance(metadata, dict) else {}


def resolve_receipt_recognizer(provider_plugin_id: str | None = None) -> CapabilityProvider:
    providers = list_receipt_recognizers()
    if provider_plugin_id:
        matched = next((provider for provider in providers if provider.plugin_id == provider_plugin_id), None)
        if matched is None:
            raise ReceiptRecognitionError("error.receipt.recognizer_provider_unavailable")
        return matched

    if not providers:
        raise ReceiptRecognitionError("error.receipt.recognizer_unavailable")
    if len(providers) > 1:
        raise ReceiptRecognitionError("error.receipt.recognizer_selection_required")
    return providers[0]
