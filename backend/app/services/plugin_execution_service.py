from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any

from backend.app.plugins.contracts import CapabilityProvider, PluginExecutionDisclosure


DISCLOSURE_ID_PATTERN = re.compile(r"^[a-z][a-z0-9_.-]{1,63}$")
DISCLOSURE_VALUE_PATTERN = re.compile(r"^[a-z][a-z0-9_.-]{1,127}$")


class PluginExecutionDisclosureError(RuntimeError):
    pass


class PluginExecutionConsentRequired(PluginExecutionDisclosureError):
    def __init__(self, disclosure_ids: list[str]):
        super().__init__(", ".join(disclosure_ids))
        self.disclosure_ids = disclosure_ids


def disclosure_to_dict(disclosure: PluginExecutionDisclosure) -> dict[str, Any]:
    return {
        "disclosure_id": disclosure.disclosure_id,
        "revision": disclosure.revision,
        "kind": disclosure.kind,
        "data_categories": list(disclosure.data_categories),
        "storage_target": disclosure.storage_target,
        "scope": disclosure.scope,
    }


def list_execution_disclosures(
    provider: CapabilityProvider,
    *,
    requesting_user_id: int,
    capability: str,
    strict: bool = True,
) -> tuple[PluginExecutionDisclosure, ...]:
    try:
        declared = provider.instance.get_execution_disclosures(requesting_user_id, capability)
        disclosures = tuple(declared or ())
        if not disclosures:
            disclosures = _legacy_diagnostics_disclosures(provider, requesting_user_id)
        return _validate_disclosures(disclosures)
    except Exception as exc:
        if strict:
            if isinstance(exc, PluginExecutionDisclosureError):
                raise
            raise PluginExecutionDisclosureError(str(exc)) from exc
        return ()


def build_execution_consent_snapshot(
    provider: CapabilityProvider,
    *,
    capability: str,
    disclosures: tuple[PluginExecutionDisclosure, ...],
    accepted_disclosure_ids: list[str] | None,
) -> dict[str, Any] | None:
    if not disclosures:
        return None
    accepted = set(accepted_disclosure_ids or [])
    missing = [item.disclosure_id for item in disclosures if item.disclosure_id not in accepted]
    if missing:
        raise PluginExecutionConsentRequired(missing)
    return {
        "accepted_at": datetime.now(UTC).isoformat(),
        "plugin_id": provider.plugin_id,
        "plugin_version": provider.plugin_version,
        "capability": capability,
        "disclosures": [disclosure_to_dict(item) for item in disclosures],
    }


def validate_execution_consent_snapshot(
    provider: CapabilityProvider,
    *,
    capability: str,
    disclosures: tuple[PluginExecutionDisclosure, ...],
    snapshot: dict[str, Any] | None,
) -> None:
    if not disclosures:
        return
    if not isinstance(snapshot, dict):
        raise PluginExecutionConsentRequired([item.disclosure_id for item in disclosures])
    if snapshot.get("plugin_id") != provider.plugin_id or snapshot.get("capability") != capability:
        raise PluginExecutionConsentRequired([item.disclosure_id for item in disclosures])
    accepted = snapshot.get("disclosures")
    if not isinstance(accepted, list):
        raise PluginExecutionConsentRequired([item.disclosure_id for item in disclosures])
    accepted_by_id = {
        item.get("disclosure_id"): item
        for item in accepted
        if isinstance(item, dict) and isinstance(item.get("disclosure_id"), str)
    }
    missing = [
        item.disclosure_id
        for item in disclosures
        if accepted_by_id.get(item.disclosure_id) != disclosure_to_dict(item)
    ]
    if missing:
        raise PluginExecutionConsentRequired(missing)


def _validate_disclosures(
    disclosures: tuple[PluginExecutionDisclosure, ...],
) -> tuple[PluginExecutionDisclosure, ...]:
    normalized: list[PluginExecutionDisclosure] = []
    seen: set[str] = set()
    for disclosure in disclosures:
        if not isinstance(disclosure, PluginExecutionDisclosure):
            raise PluginExecutionDisclosureError("Plugin returned an invalid execution disclosure.")
        if not DISCLOSURE_ID_PATTERN.fullmatch(disclosure.disclosure_id):
            raise PluginExecutionDisclosureError("Plugin returned an invalid disclosure ID.")
        if disclosure.disclosure_id in seen:
            raise PluginExecutionDisclosureError("Plugin returned duplicate disclosure IDs.")
        if not disclosure.revision or len(disclosure.revision) > 64:
            raise PluginExecutionDisclosureError("Plugin returned an invalid disclosure revision.")
        if disclosure.scope != "per_execution" or disclosure.kind != "sensitive_data_storage":
            raise PluginExecutionDisclosureError("Plugin returned an unsupported execution disclosure.")
        if not disclosure.data_categories or any(
            not DISCLOSURE_VALUE_PATTERN.fullmatch(item) for item in disclosure.data_categories
        ):
            raise PluginExecutionDisclosureError("Plugin returned invalid disclosure data categories.")
        if not DISCLOSURE_VALUE_PATTERN.fullmatch(disclosure.storage_target):
            raise PluginExecutionDisclosureError("Plugin returned an invalid disclosure storage target.")
        normalized.append(disclosure)
        seen.add(disclosure.disclosure_id)
    return tuple(normalized)


def _legacy_diagnostics_disclosures(
    provider: CapabilityProvider,
    requesting_user_id: int,
) -> tuple[PluginExecutionDisclosure, ...]:
    method = getattr(provider.instance, "get_runtime_metadata", None)
    if not callable(method):
        return ()
    metadata = method(requesting_user_id)
    if not isinstance(metadata, dict) or not metadata.get("diagnostics_enabled"):
        return ()
    return (
        PluginExecutionDisclosure(
            disclosure_id="temporary-diagnostics",
            revision="legacy-1",
            kind="sensitive_data_storage",
            data_categories=(
                "original_file",
                "processed_files",
                "runtime_logs",
                "model_requests",
                "model_responses",
            ),
            storage_target="plugin_data",
        ),
    )
