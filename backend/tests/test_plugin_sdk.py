import pytest
from pydantic import ValidationError

from backend.app.plugins.manifest import PluginManifest
from backend.app.plugins.model_gateway import HostPluginModelGateway
from backend.app.services.model_gateway import ModelGatewayError
from backend.app.services.plugin_execution_service import (
    PluginExecutionConsentRequired,
    build_execution_consent_snapshot,
    validate_execution_consent_snapshot,
)
from billweave_plugin_sdk import CapabilityProvider, PluginExecutionDisclosure


def _manifest(**overrides) -> dict:
    return {
        "id": "test-plugin",
        "name": "Test plugin",
        "version": "1.0.0",
        "entrypoint": "test_plugin:Plugin",
        "billweave_version": ">=0.3.0,<1.0.0",
        "capabilities": ["receipt.recognizer"],
        **overrides,
    }


def test_legacy_model_declaration_is_normalized_to_resource() -> None:
    manifest = PluginManifest.model_validate(_manifest(uses_models=True))

    assert manifest.resources == ["model_gateway"]
    assert manifest.as_json()["resources"] == ["model_gateway"]
    assert "uses_models" not in manifest.as_json()


def test_incompatible_plugin_api_is_rejected() -> None:
    with pytest.raises(ValidationError, match="does not support BillWeave plugin API"):
        PluginManifest.model_validate(_manifest(plugin_api_version=">=2.0.0,<3.0.0"))


def test_model_gateway_requires_declared_resource() -> None:
    gateway = HostPluginModelGateway("test-plugin", resource_enabled=False)

    with pytest.raises(ModelGatewayError) as error:
        gateway.list_available(1)

    assert error.value.code == "error.plugin.resource_not_declared"


def test_disclosure_revision_change_invalidates_old_snapshot() -> None:
    provider = CapabilityProvider(
        plugin_id="test-plugin",
        plugin_version="1.0.0",
        resources=frozenset(),
        instance=object(),
    )
    original = (
        PluginExecutionDisclosure(
            disclosure_id="temporary-diagnostics",
            revision="1",
            kind="sensitive_data_storage",
            data_categories=("runtime_logs",),
            storage_target="plugin_data",
        ),
    )
    snapshot = build_execution_consent_snapshot(
        provider,
        capability="receipt.recognizer",
        disclosures=original,
        accepted_disclosure_ids=["temporary-diagnostics"],
    )
    changed = (
        PluginExecutionDisclosure(
            disclosure_id="temporary-diagnostics",
            revision="2",
            kind="sensitive_data_storage",
            data_categories=("runtime_logs",),
            storage_target="plugin_data",
        ),
    )

    with pytest.raises(PluginExecutionConsentRequired):
        validate_execution_consent_snapshot(
            provider,
            capability="receipt.recognizer",
            disclosures=changed,
            snapshot=snapshot,
        )
