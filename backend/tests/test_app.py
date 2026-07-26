from datetime import date, timedelta, timezone, datetime
from io import BytesIO
import json
import os
from pathlib import Path
import re
import zipfile

from backend.app.services.auth_service import (
    REMEMBER_ME_SESSION_TTL_HOURS,
    cleanup_expired_sessions,
)
from backend.app.services.expense_draft_service import cleanup_expired_expense_drafts
from backend.app.services.settlement_service import generate_due_draft_batches
from backend.app.models.expense_draft import ExpenseDraft
from backend.app.models.attachment import Attachment, ReceiptParseJob, ReceiptParseResultVersion
from backend.app.models.enums import ReceiptJobStatus
from backend.app.models.ledger import Ledger
from backend.app.models.user import UserSession
from backend.app.core.database import SessionLocal
from backend.app.services.receipt_service import process_queued_jobs
from backend.app.core.security import utcnow


def initialize_superadmin(client):
    response = client.post(
        "/api/setup/initialize",
        json={"username": "admin", "password": "password123"},
    )
    assert response.status_code == 201
    return response.json()


def login(client, username, password):
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, response.text
    return response.json()


def create_ledger(
    client,
    visible_user_ids=None,
    settlement_mode="manual",
    settlement_cycle="manual",
    settlement_day=None,
    draft_auto_cleanup_enabled=True,
    draft_expiry_hours=24,
):
    visible_user_ids = visible_user_ids or [1]
    response = client.post(
        "/api/ledgers",
        json={
            "name": "Household",
            "currency": "CNY",
            "settlement_mode": settlement_mode,
            "settlement_cycle": settlement_cycle,
            "settlement_day": settlement_day,
            "draft_auto_cleanup_enabled": draft_auto_cleanup_enabled,
            "draft_expiry_hours": draft_expiry_hours,
            "visible_users": [{"user_id": user_id, "access_role": "manager"} for user_id in visible_user_ids],
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def create_member(client, ledger_id, name):
    response = client.post(
        f"/api/ledgers/{ledger_id}/members",
        json={"name": name, "is_active": True},
    )
    assert response.status_code == 200, response.text
    return response.json()


def create_expense(
    client,
    ledger_id,
    payer_member_id,
    shares,
    note=None,
    attachment_id=None,
    receipt_parse_job_id=None,
    payer_mode="single",
    payers=None,
):
    response = client.post(
        f"/api/ledgers/{ledger_id}/expenses",
        json={
            "payer_mode": payer_mode,
            "payer_member_id": payer_member_id,
            "payers": payers,
            "expense_date": "2026-04-01T09:30:00Z",
            "note": note,
            "attachment_id": attachment_id,
            "receipt_parse_job_id": receipt_parse_job_id,
            "source_type": "receipt_assisted" if receipt_parse_job_id else "manual",
            "shares": shares,
            "allocation_input": {
                "direct_shares": shares,
                "common_shares": [],
            },
        },
    )
    return response


def build_test_pdf(lines: list[str]) -> bytes:
    escaped_lines = [line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") for line in lines]
    stream_lines = ["BT", "/F1 12 Tf", "50 760 Td"]
    for index, line in enumerate(escaped_lines):
        if index > 0:
            stream_lines.append("0 -18 Td")
        stream_lines.append(f"({line}) Tj")
    stream_lines.append("ET")
    stream = "\n".join(stream_lines).encode("latin-1", errors="replace")

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]

    buffer = BytesIO()
    buffer.write(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(buffer.tell())
        buffer.write(f"{index} 0 obj\n".encode("ascii"))
        buffer.write(obj)
        buffer.write(b"\nendobj\n")

    xref_offset = buffer.tell()
    buffer.write(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    buffer.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buffer.write(f"{offset:010d} 00000 n \n".encode("ascii"))
    buffer.write(
        (
            "trailer\n"
            f"<< /Size {len(offsets)} /Root 1 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF"
        ).encode("ascii")
    )
    return buffer.getvalue()


def enable_test_receipt_recognizer(
    client,
    *,
    plugin_id: str = "test-receipt-recognizer",
    plugin_name: str = "Test Receipt Recognizer",
    uses_models: bool = False,
    diagnostics_enabled: bool = False,
) -> None:
    module_name = plugin_id.replace("-", "_")
    manifest = {
        "id": plugin_id,
        "name": plugin_name,
        "version": "1.0.0",
        "entrypoint": f"{module_name}:Plugin",
        "billweave_version": ">=0.1.0,<1.0.0",
        "plugin_api_version": ">=1.0.0,<2.0.0",
        "capabilities": ["receipt.recognizer"],
        "resources": ["model_gateway"] if uses_models else [],
    }
    source = """
from billweave_plugin_sdk import BillWeavePlugin, PluginExecutionDisclosure, ReceiptRecognitionResult

class Plugin(BillWeavePlugin):
    def recognize_receipt(self, request):
        return ReceiptRecognitionResult(
            raw_text="Sample Store\\nApple 3,40\\nTOTAL 3,40",
            parsed_result={
                "merchant_candidate": "Sample Store",
                "date_candidate": "2026-04-01",
                "total_amount_candidate": 3.4,
                "currency_candidate": "EUR",
                "items": [{
                    "item_id": "item-1",
                    "raw_text": "Apple 3,40",
                    "name": "Apple",
                    "amount_cents": 340,
                    "kind": "item",
                    "detail": None,
                    "confidence": 1.0,
                    "search_query": "Apple Sample Store",
                }],
                "ignored_lines": [],
                "warnings": [],
            },
        )

    def refresh_parsed_result(self, parsed_result):
        return dict(parsed_result)
"""
    if diagnostics_enabled:
        source += """
    def get_execution_disclosures(self, requesting_user_id, capability):
        return (
            PluginExecutionDisclosure(
                disclosure_id="temporary-diagnostics",
                revision="1",
                kind="sensitive_data_storage",
                data_categories=("original_file", "runtime_logs"),
                storage_target="plugin_data",
            ),
        )
"""
    archive_buffer = BytesIO()
    with zipfile.ZipFile(archive_buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr(f"{module_name}.py", source)

    install_response = client.post(
        "/api/system/plugins/install",
        files={"file": (f"{plugin_id}.zip", archive_buffer.getvalue(), "application/zip")},
    )
    assert install_response.status_code == 201, install_response.text
    enable_response = client.post(f"/api/system/plugins/{plugin_id}/enable")
    assert enable_response.status_code == 200, enable_response.text


def complete_receipt_job(client, ledger_id: int, response):
    payload = response.json()
    assert payload["status"] == "queued", payload
    with SessionLocal() as db:
        assert process_queued_jobs(db) == 1
    completed = client.get(f"/api/ledgers/{ledger_id}/receipt-jobs/{payload['id']}")
    assert completed.status_code == 200, completed.text
    return completed


def test_setup_can_only_run_once(client):
    assert client.get("/api/setup/status").json() == {"initialized": False}
    initialize_superadmin(client)
    assert client.get("/api/setup/status").json() == {"initialized": True}
    second_attempt = client.post(
        "/api/setup/initialize",
        json={"username": "admin2", "email": "admin2@example.com", "password": "password123"},
    )
    assert second_attempt.status_code == 409


def _create_model_profile_payload(name="Vision model", model_id="vision-model"):
    return {
        "name": name,
        "model_id": model_id,
        "capability_overrides": {"vision": "supported", "tools": "unknown"},
        "default_parameters": {"temperature": 0},
        "extra_body": {},
        "max_concurrency": 1,
        "queue_timeout_seconds": 120,
        "connect_timeout_seconds": 20,
        "read_timeout_seconds": 120,
        "connect_retries": 2,
        "http_retries": 2,
        "read_timeout_retries": 0,
        "is_enabled": True,
    }


def test_personal_model_provider_keeps_secrets_write_only_and_requires_plugin_grant(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)

    create_response = client.post(
        "/api/model-providers",
        json={
            "name": "Personal API",
            "base_url": "https://models.example.com/v1",
            "api_key": "private-key",
            "custom_headers": {"X-Account": "private-value"},
        },
    )
    assert create_response.status_code == 201, create_response.text
    connection = create_response.json()["connection"]
    assert connection["has_api_key"] is True
    assert connection["custom_header_names"] == ["X-Account"]
    assert "private-key" not in create_response.text
    assert "private-value" not in create_response.text

    profile_response = client.post(
        f"/api/model-providers/{connection['id']}/profiles",
        json=_create_model_profile_payload(),
    )
    assert profile_response.status_code == 201, profile_response.text
    profile = profile_response.json()
    assert client.get("/api/model-providers/available/test-receipt-recognizer").json() == []

    grant_response = client.put(
        f"/api/model-providers/profiles/{profile['id']}/grants",
        json={
            "plugin_id": "test-receipt-recognizer",
            "permission_groups": [],
            "allowed_user_ids": [],
            "denied_user_ids": [],
            "is_default": True,
        },
    )
    assert grant_response.status_code == 200, grant_response.text
    assert grant_response.json()["allowed_user_ids"] == [1]
    available = client.get("/api/model-providers/available/test-receipt-recognizer").json()
    assert [item["id"] for item in available] == [profile["id"]]
    assert available[0]["is_default"] is True


def test_personal_model_profile_enabled_state_can_be_toggled(client):
    initialize_superadmin(client)
    connection_response = client.post(
        "/api/model-providers",
        json={
            "name": "Toggle API",
            "base_url": "https://models.example.com/v1",
            "api_key": "private-key",
        },
    )
    assert connection_response.status_code == 201, connection_response.text
    connection = connection_response.json()["connection"]
    profile_response = client.post(
        f"/api/model-providers/{connection['id']}/profiles",
        json=_create_model_profile_payload(),
    )
    assert profile_response.status_code == 201, profile_response.text
    profile = profile_response.json()

    disable_response = client.patch(
        f"/api/model-providers/profiles/{profile['id']}/enabled",
        json={"is_enabled": False},
    )
    assert disable_response.status_code == 200, disable_response.text
    assert disable_response.json()["is_enabled"] is False

    enable_response = client.patch(
        f"/api/model-providers/profiles/{profile['id']}/enabled",
        json={"is_enabled": True},
    )
    assert enable_response.status_code == 200, enable_response.text
    assert enable_response.json()["is_enabled"] is True
    listed_profile = client.get("/api/model-providers").json()[0]["profiles"][0]
    assert listed_profile["is_enabled"] is True


def test_failed_model_connection_test_reports_latency(client, monkeypatch):
    from backend.app.services import model_testing_service
    from backend.app.services.model_gateway import ModelGatewayError

    initialize_superadmin(client)
    connection_response = client.post(
        "/api/model-providers",
        json={
            "name": "Unavailable API",
            "base_url": "https://models.example.com/v1",
            "api_key": "private-key",
        },
    )
    connection = connection_response.json()["connection"]
    profile_response = client.post(
        f"/api/model-providers/{connection['id']}/profiles",
        json=_create_model_profile_payload(),
    )
    profile = profile_response.json()

    async def fail_connection_test(*_args, **_kwargs):
        raise ModelGatewayError("error.model.connect_failed")

    monkeypatch.setattr(model_testing_service, "test_model_profile", fail_connection_test)
    response = client.post(
        f"/api/model-providers/profiles/{profile['id']}/test",
        json={"kind": "connection"},
    )

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "failed"
    assert response.json()["latency_ms"] is not None
    assert response.json()["latency_ms"] >= 0


def test_shared_model_plugin_grant_updates_are_persisted(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)
    first_user = client.post(
        "/api/users",
        json={"username": "grant-first", "password": "password123", "permission_group": "user"},
    ).json()
    second_user = client.post(
        "/api/users",
        json={"username": "grant-second", "password": "password123", "permission_group": "user"},
    ).json()
    connection_response = client.post(
        "/api/system/model-providers",
        json={
            "name": "Grant update API",
            "base_url": "https://shared.example.com/v1",
            "api_key_env_var": "BILLWEAVE_MODEL_KEY_SHARED",
        },
    )
    assert connection_response.status_code == 201, connection_response.text
    connection = connection_response.json()["connection"]
    profile_response = client.post(
        f"/api/system/model-providers/{connection['id']}/profiles",
        json=_create_model_profile_payload("Grant model", "grant-model"),
    )
    assert profile_response.status_code == 201, profile_response.text
    profile = profile_response.json()

    create_response = client.put(
        f"/api/system/model-providers/profiles/{profile['id']}/grants",
        json={
            "plugin_id": "test-receipt-recognizer",
            "permission_groups": ["user"],
            "allowed_user_ids": [first_user["id"]],
            "denied_user_ids": [],
            "is_default": False,
            "daily_request_limit": 10,
        },
    )
    assert create_response.status_code == 200, create_response.text

    update_response = client.put(
        f"/api/system/model-providers/profiles/{profile['id']}/grants",
        json={
            "plugin_id": "test-receipt-recognizer",
            "permission_groups": ["admin"],
            "allowed_user_ids": [second_user["id"]],
            "denied_user_ids": [first_user["id"]],
            "is_default": True,
            "daily_request_limit": 25,
            "per_user_daily_token_limit": 5000,
        },
    )
    assert update_response.status_code == 200, update_response.text
    expected = {
        "permission_groups": ["admin"],
        "allowed_user_ids": [second_user["id"]],
        "denied_user_ids": [first_user["id"]],
        "is_default": True,
        "daily_request_limit": 25,
        "per_user_daily_token_limit": 5000,
    }
    updated = update_response.json()
    for key, value in expected.items():
        assert updated[key] == value

    grants_response = client.get(f"/api/system/model-providers/profiles/{profile['id']}/grants")
    assert grants_response.status_code == 200, grants_response.text
    persisted = grants_response.json()[0]
    for key, value in expected.items():
        assert persisted[key] == value


def test_personal_model_provider_cannot_reference_environment_or_private_network(client):
    initialize_superadmin(client)
    response = client.post(
        "/api/model-providers",
        json={
            "name": "Unsafe personal API",
            "base_url": "http://127.0.0.1:11434/v1",
            "api_key_env_var": "BILLWEAVE_MODEL_KEY_LOCAL",
            "allow_private_network": True,
            "allow_insecure_http": True,
        },
    )
    assert response.status_code == 403, response.text


def test_shared_model_grant_uses_group_allow_and_user_deny(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)
    first_user_response = client.post(
        "/api/users",
        json={"username": "allowed", "password": "password123", "permission_group": "user"},
    )
    second_user_response = client.post(
        "/api/users",
        json={"username": "denied", "password": "password123", "permission_group": "user"},
    )
    assert first_user_response.status_code == 200, first_user_response.text
    assert second_user_response.status_code == 200, second_user_response.text
    allowed_user = first_user_response.json()
    denied_user = second_user_response.json()

    connection_response = client.post(
        "/api/system/model-providers",
        json={
            "name": "Shared API",
            "base_url": "https://shared.example.com/v1",
            "api_key_env_var": "BILLWEAVE_MODEL_KEY_SHARED",
        },
    )
    assert connection_response.status_code == 201, connection_response.text
    connection = connection_response.json()["connection"]
    profile_response = client.post(
        f"/api/system/model-providers/{connection['id']}/profiles",
        json=_create_model_profile_payload("Shared vision", "shared-vision"),
    )
    assert profile_response.status_code == 201, profile_response.text
    profile = profile_response.json()
    grant_response = client.put(
        f"/api/system/model-providers/profiles/{profile['id']}/grants",
        json={
            "plugin_id": "test-receipt-recognizer",
            "permission_groups": ["user"],
            "allowed_user_ids": [],
            "denied_user_ids": [denied_user["id"]],
            "is_default": True,
        },
    )
    assert grant_response.status_code == 200, grant_response.text

    login(client, "allowed", "password123")
    allowed_models = client.get("/api/model-providers/available/test-receipt-recognizer")
    assert allowed_models.status_code == 200, allowed_models.text
    assert [item["id"] for item in allowed_models.json()] == [profile["id"]]

    login(client, "denied", "password123")
    denied_models = client.get("/api/model-providers/available/test-receipt-recognizer")
    assert denied_models.status_code == 200, denied_models.text
    assert denied_models.json() == []


def test_shared_model_external_data_consent_is_revision_bound(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client, uses_models=True)
    user_response = client.post(
        "/api/users",
        json={"username": "receipt-user", "password": "password123", "permission_group": "user"},
    )
    assert user_response.status_code == 200, user_response.text

    connection_response = client.post(
        "/api/system/model-providers",
        json={
            "name": "Shared receipt API",
            "base_url": "https://shared.example.com/v1",
            "api_key_env_var": "BILLWEAVE_MODEL_KEY_SHARED",
        },
    )
    connection = connection_response.json()["connection"]
    profile_payload = _create_model_profile_payload("Shared receipt model", "receipt-model")
    profile_payload["privacy_notice_enabled"] = True
    profile_response = client.post(
        f"/api/system/model-providers/{connection['id']}/profiles",
        json=profile_payload,
    )
    assert profile_response.status_code == 201, profile_response.text
    profile = profile_response.json()
    grant_response = client.put(
        f"/api/system/model-providers/profiles/{profile['id']}/grants",
        json={
            "plugin_id": "test-receipt-recognizer",
            "permission_groups": ["user"],
            "allowed_user_ids": [],
            "denied_user_ids": [],
            "is_default": True,
        },
    )
    assert grant_response.status_code == 200, grant_response.text

    login(client, "receipt-user", "password123")
    available = client.get("/api/model-providers/available/test-receipt-recognizer").json()
    assert available[0]["consent_required"] is True
    assert available[0]["consented"] is False
    consent_response = client.post(
        "/api/model-providers/available/test-receipt-recognizer/consent",
        json={"model_profile_id": profile["id"]},
    )
    assert consent_response.status_code == 200, consent_response.text
    assert consent_response.json()["consented"] is True

    login(client, "admin", "password123")
    profile_payload["privacy_notice"] = "Updated disclosure"
    update_response = client.put(
        f"/api/system/model-providers/profiles/{profile['id']}",
        json=profile_payload,
    )
    assert update_response.status_code == 200, update_response.text
    login(client, "receipt-user", "password123")
    assert client.get(
        "/api/model-providers/available/test-receipt-recognizer"
    ).json()[0]["consented"] is False


def test_receipt_history_cleanup_applies_retention_and_keeps_referenced_jobs(client, db_session):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    upload = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("receipt.pdf", build_test_pdf(["TOTAL 1.00"]), "application/pdf")},
    )
    assert upload.status_code == 200, upload.text
    attachment_id = upload.json()["attachment"]["id"]

    now = utcnow()
    completed_job = ReceiptParseJob(
        ledger_id=ledger["id"],
        attachment_id=attachment_id,
        status=ReceiptJobStatus.DONE,
        requested_by_user_id=1,
        created_at=now,
        updated_at=now,
        finished_at=now,
        parsed_result_json={"items": []},
    )
    db_session.add(completed_job)
    db_session.flush()
    for version_number in range(1, 5):
        db_session.add(
            ReceiptParseResultVersion(
                receipt_parse_job_id=completed_job.id,
                version_number=version_number,
                result_kind="correction" if version_number > 1 else "provider",
                result_json={"items": [], "version": version_number},
                created_by_user_id=1,
                created_at=now,
            )
        )
    expired_failed_job = ReceiptParseJob(
        ledger_id=ledger["id"],
        attachment_id=attachment_id,
        status=ReceiptJobStatus.FAILED,
        error_message="error.receipt.parse_failed",
        requested_by_user_id=1,
        created_at=now - timedelta(days=40),
        updated_at=now - timedelta(days=40),
        finished_at=now - timedelta(days=40),
    )
    db_session.add(expired_failed_job)
    referenced_failed_job = ReceiptParseJob(
        ledger_id=ledger["id"],
        attachment_id=attachment_id,
        status=ReceiptJobStatus.FAILED,
        error_message="error.receipt.parse_failed",
        requested_by_user_id=1,
        created_at=now - timedelta(days=40),
        updated_at=now - timedelta(days=40),
        finished_at=now - timedelta(days=40),
    )
    db_session.add(referenced_failed_job)
    db_session.flush()
    db_session.add(
        ExpenseDraft(
            ledger_id=ledger["id"],
            attachment_id=attachment_id,
            receipt_parse_job_id=referenced_failed_job.id,
            payload_json={},
            created_by_user_id=1,
            created_at=now,
            updated_at=now,
        )
    )
    db_session.commit()
    expired_failed_job_id = expired_failed_job.id
    referenced_failed_job_id = referenced_failed_job.id

    settings_response = client.put(
        "/api/system/maintenance/receipt",
        json={"result_version_retention_count": 2, "failed_job_retention_days": 30},
    )
    assert settings_response.status_code == 200, settings_response.text
    cleanup_response = client.post("/api/system/maintenance/receipt/cleanup")
    assert cleanup_response.status_code == 200, cleanup_response.text
    assert cleanup_response.json() == {"removed_result_versions": 2, "removed_failed_jobs": 1}
    db_session.expire_all()
    remaining_versions = db_session.query(ReceiptParseResultVersion).filter_by(
        receipt_parse_job_id=completed_job.id
    ).order_by(ReceiptParseResultVersion.version_number).all()
    assert [item.version_number for item in remaining_versions] == [3, 4]
    assert db_session.get(ReceiptParseJob, expired_failed_job_id) is None
    assert db_session.get(ReceiptParseJob, referenced_failed_job_id) is not None


def test_user_email_is_optional(client):
    initialize_superadmin(client)
    response = client.post(
        "/api/users",
        json={"username": "alice", "password": "password123"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["email"] is None


def test_current_user_can_update_profile_and_password(client):
    initialize_superadmin(client)

    profile_update = client.patch(
        "/api/auth/me",
        json={"username": "admin-renamed", "email": "admin@example.com"},
    )
    assert profile_update.status_code == 200, profile_update.text
    assert profile_update.json()["username"] == "admin-renamed"
    assert profile_update.json()["email"] == "admin@example.com"

    invalid_password_change = client.patch(
        "/api/auth/me",
        json={"current_password": "wrong-password", "new_password": "newpassword123"},
    )
    assert invalid_password_change.status_code == 401

    password_change = client.patch(
        "/api/auth/me",
        json={"current_password": "password123", "new_password": "newpassword123"},
    )
    assert password_change.status_code == 200, password_change.text

    client.post("/api/auth/logout")
    relogin = login(client, "admin-renamed", "newpassword123")
    assert relogin["username"] == "admin-renamed"


def test_superadmin_can_edit_other_users(client):
    initialize_superadmin(client)
    create_response = client.post(
        "/api/users",
        json={"username": "alice", "password": "password123"},
    )
    assert create_response.status_code == 200, create_response.text
    user_id = create_response.json()["id"]

    update_response = client.patch(
        f"/api/users/{user_id}",
        json={
          "username": "alice-edited",
          "email": "alice@example.com",
          "password": "updatedpass123",
        },
    )
    assert update_response.status_code == 200, update_response.text
    payload = update_response.json()
    assert payload["username"] == "alice-edited"
    assert payload["email"] == "alice@example.com"

    client.post("/api/auth/logout")
    relogin = login(client, "alice-edited", "updatedpass123")
    assert relogin["username"] == "alice-edited"


def test_auth_is_required_for_ledgers(client):
    response = client.get("/api/ledgers")
    assert response.status_code == 401


def test_remembered_login_cookie_and_session_last_30_days(client, db_session):
    initialize_superadmin(client)
    client.post("/api/auth/logout")

    response = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "password123", "remember_me": True},
    )

    assert response.status_code == 200, response.text
    set_cookie = response.headers["set-cookie"].lower()
    assert f"max-age={REMEMBER_ME_SESSION_TTL_HOURS * 3600}" in set_cookie

    session = db_session.query(UserSession).order_by(UserSession.id.desc()).first()
    assert session is not None
    expires_at = session.expires_at if session.expires_at.tzinfo else session.expires_at.replace(tzinfo=timezone.utc)
    remaining = expires_at - datetime.now(timezone.utc)
    assert timedelta(days=29, hours=23) <= remaining <= timedelta(days=30, minutes=1)


def test_non_remembered_login_keeps_session_cookie(client):
    initialize_superadmin(client)
    client.post("/api/auth/logout")

    response = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "password123", "remember_me": False},
    )

    assert response.status_code == 200, response.text
    set_cookie = response.headers["set-cookie"].lower()
    assert "max-age=" not in set_cookie


def test_expired_session_cleanup_removes_only_expired_sessions(client, db_session):
    user = initialize_superadmin(client)
    now = datetime.now(timezone.utc)
    expired_session = UserSession(
        user_id=user["id"],
        session_token_hash="expired-token-hash",
        expires_at=now - timedelta(minutes=1),
        created_at=now - timedelta(days=2),
        last_seen_at=now - timedelta(days=2),
    )
    active_session = UserSession(
        user_id=user["id"],
        session_token_hash="active-token-hash",
        expires_at=now + timedelta(minutes=1),
        created_at=now,
        last_seen_at=now,
    )
    db_session.add_all([expired_session, active_session])
    db_session.commit()

    removed_count = cleanup_expired_sessions(db_session)

    assert removed_count == 1
    assert db_session.get(UserSession, expired_session.id) is None
    assert db_session.get(UserSession, active_session.id) is not None


def test_expense_validation_and_balances(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    invalid = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 400},
            {"member_id": bob["id"], "amount_cents": 400},
        ],
        note="Groceries",
    )
    assert invalid.status_code == 200

    invalid_update = client.patch(
        f"/api/ledgers/{ledger['id']}/expenses/{invalid.json()['id']}",
        json={
            "shares": [
                {"member_id": alice["id"], "amount_cents": 400},
                {"member_id": bob["id"], "amount_cents": 300},
            ]
        },
    )
    assert invalid_update.status_code == 200
    assert invalid_update.json()["total_amount_cents"] == 700

    valid = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": bob["id"], "amount_cents": 500},
        ],
        note="Second groceries",
    )
    assert valid.status_code == 200, valid.text
    assert valid.json()["expense_date"].endswith("Z")

    balances = client.get(f"/api/ledgers/{ledger['id']}/balances")
    assert balances.status_code == 200
    rows = {row["member_name"]: row for row in balances.json()}
    assert rows["Alice"]["balance_cents"] == 800
    assert rows["Bob"]["balance_cents"] == -800


def test_negative_shares_are_supported_in_single_payer_mode(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    response = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": bob["id"], "amount_cents": -100},
        ],
        note="Bottle return offset",
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["total_amount_cents"] == 400
    assert payload["payers"] == [
        {
            "id": payload["payers"][0]["id"],
            "member_id": alice["id"],
            "amount_cents": 400,
        }
    ]

    balances = client.get(f"/api/ledgers/{ledger['id']}/balances")
    assert balances.status_code == 200, balances.text
    rows = {row["member_name"]: row for row in balances.json()}
    assert rows["Alice"]["balance_cents"] == -100
    assert rows["Bob"]["balance_cents"] == 100


def test_multi_payer_expense_is_supported(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    response = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": bob["id"], "amount_cents": 200},
        ],
        note="Groceries with pfand",
        payer_mode="multi",
        payers=[
            {"member_id": alice["id"], "amount_cents": 400},
            {"member_id": bob["id"], "amount_cents": 300},
        ],
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["payer_mode"] == "multi"
    assert [item["member_id"] for item in payload["payers"]] == [alice["id"], bob["id"]]
    assert [item["amount_cents"] for item in payload["payers"]] == [400, 300]

    balances = client.get(f"/api/ledgers/{ledger['id']}/balances")
    assert balances.status_code == 200, balances.text
    rows = {row["member_name"]: row for row in balances.json()}
    assert rows["Alice"]["balance_cents"] == -100
    assert rows["Bob"]["balance_cents"] == 100


def test_expense_datetime_can_be_updated(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    expense = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": bob["id"], "amount_cents": 500},
        ],
        note="Lunch",
    )
    assert expense.status_code == 200, expense.text

    update_response = client.patch(
        f"/api/ledgers/{ledger['id']}/expenses/{expense.json()['id']}",
        json={
            "expense_date": "2026-04-01T18:45:00Z",
            "note": "Late lunch",
        },
    )
    assert update_response.status_code == 200, update_response.text
    assert update_response.json()["expense_date"] == "2026-04-01T18:45:00Z"
    assert update_response.json()["note"] == "Late lunch"


def test_ledger_member_can_only_be_deleted_without_related_records(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    delete_bob = client.delete(f"/api/ledgers/{ledger['id']}/members/{bob['id']}")
    assert delete_bob.status_code == 200, delete_bob.text
    assert delete_bob.json() == {
        "message": {
            "code": "message.ledger.member.deleted",
            "params": {},
        }
    }
    members_after_delete = client.get(f"/api/ledgers/{ledger['id']}/members")
    assert members_after_delete.status_code == 200, members_after_delete.text
    assert [member["name"] for member in members_after_delete.json()] == ["Alice"]

    charlie = create_member(client, ledger["id"], "Charlie")

    expense_response = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": charlie["id"], "amount_cents": 200},
        ],
        note="Alice expense",
    )
    assert expense_response.status_code == 200, expense_response.text

    delete_alice = client.delete(f"/api/ledgers/{ledger['id']}/members/{alice['id']}")
    assert delete_alice.status_code == 409, delete_alice.text
    assert delete_alice.json()["detail"] == {
        "code": "error.ledger.member.has_related_expenses",
        "params": {},
    }
    return
    assert delete_bob.json() == {"message": "成员已删除。"}

    members_after_delete = client.get(f"/api/ledgers/{ledger['id']}/members")
    assert members_after_delete.status_code == 200, members_after_delete.text
    assert [member["name"] for member in members_after_delete.json()] == ["Alice"]

    charlie = create_member(client, ledger["id"], "Charlie")

    expense_response = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": charlie["id"], "amount_cents": 200},
        ],
        note="Alice expense",
    )
    assert expense_response.status_code == 200, expense_response.text

    delete_alice = client.delete(f"/api/ledgers/{ledger['id']}/members/{alice['id']}")
    assert delete_alice.status_code == 409, delete_alice.text
    assert delete_alice.json()["detail"] == {
        "code": "error.ledger.member.has_related_expenses",
        "params": {},
    }
    return
    assert delete_alice.json()["detail"] == "该成员已有相关账目，无法删除。"


def test_expense_page_endpoint_supports_pagination_and_filters(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    for index in range(105):
        response = create_expense(
            client,
            ledger["id"],
            alice["id"],
            [
                {"member_id": alice["id"], "amount_cents": 100},
                {"member_id": bob["id"], "amount_cents": 100},
            ],
            note=f"Expense {index}",
        )
        assert response.status_code == 200, response.text

    first_page = client.get(f"/api/ledgers/{ledger['id']}/expenses/page")
    assert first_page.status_code == 200, first_page.text
    first_payload = first_page.json()
    assert len(first_payload["items"]) == 100
    assert first_payload["offset"] == 0
    assert first_payload["limit"] == 100
    assert first_payload["has_more"] is True
    assert first_payload["next_offset"] == 100
    assert first_payload["items"][0]["note"] == "Expense 104"

    second_page = client.get(f"/api/ledgers/{ledger['id']}/expenses/page?offset=100")
    assert second_page.status_code == 200, second_page.text
    second_payload = second_page.json()
    assert len(second_payload["items"]) == 5
    assert second_payload["has_more"] is False
    assert second_payload["next_offset"] is None

    filtered_page = client.get(f"/api/ledgers/{ledger['id']}/expenses/page?keyword=expense%20104")
    assert filtered_page.status_code == 200, filtered_page.text
    filtered_payload = filtered_page.json()
    assert [item["note"] for item in filtered_payload["items"]] == ["Expense 104"]


def test_settlement_scope_hash_conflict(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")
    valid = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 600},
            {"member_id": bob["id"], "amount_cents": 600},
        ],
        note="Dinner",
    )
    assert valid.status_code == 200

    preview = client.post(f"/api/ledgers/{ledger['id']}/settlements/preview")
    assert preview.status_code == 200
    scope_hash = preview.json()["scope_hash"]

    second_expense = create_expense(
        client,
        ledger["id"],
        bob["id"],
        [
            {"member_id": alice["id"], "amount_cents": 300},
            {"member_id": bob["id"], "amount_cents": 300},
        ],
        note="Supplies",
    )
    assert second_expense.status_code == 200

    confirm = client.post(
        f"/api/ledgers/{ledger['id']}/settlement-batches/confirm",
        json={"scope_hash": scope_hash, "mode": "manual"},
    )
    assert confirm.status_code == 409


def test_selected_expenses_can_be_previewed_and_confirmed(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    first_expense = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 600},
            {"member_id": bob["id"], "amount_cents": 600},
        ],
        note="Dinner",
    ).json()
    second_expense = create_expense(
        client,
        ledger["id"],
        bob["id"],
        [
            {"member_id": alice["id"], "amount_cents": 300},
            {"member_id": bob["id"], "amount_cents": 300},
        ],
        note="Supplies",
    ).json()

    preview = client.post(
        f"/api/ledgers/{ledger['id']}/settlements/preview",
        json={"expense_ids": [first_expense["id"]]},
    )
    assert preview.status_code == 200, preview.text
    preview_payload = preview.json()
    assert preview_payload["expense_ids"] == [first_expense["id"]]

    confirm = client.post(
        f"/api/ledgers/{ledger['id']}/settlement-batches/confirm",
        json={
            "scope_hash": preview_payload["scope_hash"],
            "mode": "manual",
            "expense_ids": [first_expense["id"]],
        },
    )
    assert confirm.status_code == 200, confirm.text
    assert confirm.json()["expense_ids"] == [first_expense["id"]]

    remaining_expenses = client.post(
        f"/api/ledgers/{ledger['id']}/settlements/preview",
        json={"expense_ids": [second_expense["id"]]},
    )
    assert remaining_expenses.status_code == 200
    assert remaining_expenses.json()["expense_ids"] == [second_expense["id"]]


def test_settlement_batch_detail_and_cancel(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    expense = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 600},
            {"member_id": bob["id"], "amount_cents": 600},
        ],
        note="Dinner",
    ).json()

    preview = client.post(
        f"/api/ledgers/{ledger['id']}/settlements/preview",
        json={"expense_ids": [expense["id"]]},
    ).json()
    batch = client.post(
        f"/api/ledgers/{ledger['id']}/settlement-batches/confirm",
        json={
            "scope_hash": preview["scope_hash"],
            "mode": "manual",
            "expense_ids": [expense["id"]],
        },
    )
    assert batch.status_code == 200, batch.text
    batch_id = batch.json()["id"]

    detail = client.get(f"/api/ledgers/{ledger['id']}/settlement-batches/{batch_id}/detail-preview")
    assert detail.status_code == 200, detail.text
    assert detail.json()["expense_ids"] == [expense["id"]]

    cancel = client.post(f"/api/ledgers/{ledger['id']}/settlement-batches/{batch_id}/cancel")
    assert cancel.status_code == 200, cancel.text
    assert cancel.json()["status"] == "cancelled"

    available_again = client.post(
        f"/api/ledgers/{ledger['id']}/settlements/preview",
        json={"expense_ids": [expense["id"]]},
    )
    assert available_again.status_code == 200


def test_receipt_upload_requires_manual_parse_start(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    file_stream = BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store"]))
    response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", file_stream, "application/pdf")},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    attachment = payload["attachment"]
    stored_path = Path(os.environ["BILLWEAVE_STORAGE_DIR"]) / attachment["file_path"]
    assert stored_path.exists()
    assert payload["receipt_job"] is None

    jobs_response = client.get(f"/api/ledgers/{ledger['id']}/receipt-jobs")
    assert jobs_response.status_code == 200
    assert jobs_response.json() == []


def test_receipt_upload_rejects_unsupported_file_types(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)

    response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.txt", BytesIO(b"plain text receipt"), "text/plain")},
    )

    assert response.status_code == 422, response.text
    assert response.json()["detail"] == {
        "code": "error.receipt.upload.unsupported_file_type",
        "params": {},
    }
    return
    assert response.json()["detail"] == "仅支持上传 PDF 或图片类型的票据文件。"


def test_attachment_parse_can_be_started_manually(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)
    ledger = create_ledger(client)
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store", "Apple 3,40"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment_id = upload_response.json()["attachment"]["id"]

    parse_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse")
    assert parse_response.status_code == 200, parse_response.text
    parse_response = complete_receipt_job(client, ledger["id"], parse_response)
    payload = parse_response.json()
    assert payload["attachment_id"] == attachment_id
    assert payload["status"] == "done"
    assert payload["parsed_result_json"]["items"]

    repeated_parse = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse")
    assert repeated_parse.status_code == 200, repeated_parse.text
    assert repeated_parse.json()["id"] == payload["id"]


def test_attachment_parse_fails_without_enabled_recognizer(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34"])), "application/pdf")},
    )
    attachment_id = upload_response.json()["attachment"]["id"]

    parse_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse")

    assert parse_response.status_code == 200, parse_response.text
    assert parse_response.json()["status"] == "failed"
    assert parse_response.json()["error"] == {
        "code": "error.receipt.recognizer_unavailable",
        "params": {},
    }

    repeated_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse")
    assert repeated_response.status_code == 200, repeated_response.text
    assert repeated_response.json()["id"] == parse_response.json()["id"]


def test_receipt_recognizers_can_coexist_and_require_explicit_selection(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(
        client,
        plugin_id="test-receipt-recognizer-a",
        plugin_name="Test Recognizer A",
    )
    enable_test_receipt_recognizer(
        client,
        plugin_id="test-receipt-recognizer-b",
        plugin_name="Test Recognizer B",
    )

    capabilities_response = client.get("/api/system/capabilities")
    assert capabilities_response.status_code == 200, capabilities_response.text
    receipt_capability = next(
        item
        for item in capabilities_response.json()["capabilities"]
        if item["capability"] == "receipt.recognizer"
    )
    assert [provider["plugin_id"] for provider in receipt_capability["providers"]] == [
        "test-receipt-recognizer-a",
        "test-receipt-recognizer-b",
    ]

    ledger = create_ledger(client)
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34"])), "application/pdf")},
    )
    attachment_id = upload_response.json()["attachment"]["id"]

    ambiguous_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse")
    assert ambiguous_response.status_code == 200, ambiguous_response.text
    assert ambiguous_response.json()["error"] == {
        "code": "error.receipt.recognizer_selection_required",
        "params": {},
    }

    selected_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse"
        "?provider_plugin_id=test-receipt-recognizer-b"
    )
    assert selected_response.status_code == 200, selected_response.text
    selected_response = complete_receipt_job(client, ledger["id"], selected_response)
    assert selected_response.json()["status"] == "done"
    assert selected_response.json()["provider_plugin_id"] == "test-receipt-recognizer-b"


def test_receipt_execution_disclosures_require_explicit_consent(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client, diagnostics_enabled=True)

    capabilities_response = client.get("/api/system/capabilities")
    assert capabilities_response.status_code == 200, capabilities_response.text
    receipt_capability = next(
        item
        for item in capabilities_response.json()["capabilities"]
        if item["capability"] == "receipt.recognizer"
    )
    provider = receipt_capability["providers"][0]
    assert provider["resources"] == []
    assert provider["execution_disclosures"] == [
        {
            "disclosure_id": "temporary-diagnostics",
            "revision": "1",
            "kind": "sensitive_data_storage",
            "data_categories": ["original_file", "runtime_logs"],
            "storage_target": "plugin_data",
            "scope": "per_execution",
        }
    ]

    ledger = create_ledger(client)
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment_id = upload_response.json()["attachment"]["id"]

    rejected_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse"
    )
    assert rejected_response.status_code == 409, rejected_response.text
    assert rejected_response.json()["detail"] == {
        "code": "error.plugin.execution_disclosure_consent_required",
        "params": {"disclosure_ids": "temporary-diagnostics"},
    }

    accepted_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/parse"
        "?accepted_disclosure_id=temporary-diagnostics"
    )
    assert accepted_response.status_code == 200, accepted_response.text
    with SessionLocal() as db:
        queued_job = db.get(ReceiptParseJob, accepted_response.json()["id"])
        assert queued_job is not None
        assert queued_job.execution_consent_snapshot_json["disclosures"] == provider["execution_disclosures"]
    accepted_response = complete_receipt_job(client, ledger["id"], accepted_response)
    assert accepted_response.json()["status"] == "done"


def test_expense_draft_lifecycle_and_delete_cleans_attachment(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)
    ledger = create_ledger(client)

    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store", "Apple 3,40"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment = upload_response.json()["attachment"]
    stored_path = Path(os.environ["BILLWEAVE_STORAGE_DIR"]) / attachment["file_path"]
    assert stored_path.exists()

    parse_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment['id']}/parse")
    assert parse_response.status_code == 200, parse_response.text
    parse_response = complete_receipt_job(client, ledger["id"], parse_response)
    receipt_job = parse_response.json()

    create_draft_response = client.post(
        f"/api/ledgers/{ledger['id']}/expense-drafts",
        json={
            "attachment_id": attachment["id"],
            "receipt_parse_job_id": receipt_job["id"],
            "payload_json": {
                "payer_mode": "single",
                "note": "Draft groceries",
            },
        },
    )
    assert create_draft_response.status_code == 200, create_draft_response.text
    draft = create_draft_response.json()
    assert draft["attachment_id"] == attachment["id"]
    assert draft["receipt_parse_job_id"] == receipt_job["id"]
    assert draft["payload_json"]["note"] == "Draft groceries"

    list_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts")
    assert list_response.status_code == 200, list_response.text
    assert [item["id"] for item in list_response.json()] == [draft["id"]]

    detail_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts/{draft['id']}")
    assert detail_response.status_code == 200, detail_response.text
    assert detail_response.json()["id"] == draft["id"]

    update_response = client.patch(
        f"/api/ledgers/{ledger['id']}/expense-drafts/{draft['id']}",
        json={
            "attachment_id": attachment["id"],
            "receipt_parse_job_id": receipt_job["id"],
            "payload_json": {
                "payer_mode": "single",
                "note": "Updated draft groceries",
            },
        },
    )
    assert update_response.status_code == 200, update_response.text
    assert update_response.json()["payload_json"]["note"] == "Updated draft groceries"

    delete_response = client.delete(f"/api/ledgers/{ledger['id']}/expense-drafts/{draft['id']}")
    assert delete_response.status_code == 200, delete_response.text

    drafts_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts")
    assert drafts_response.status_code == 200, drafts_response.text
    assert drafts_response.json() == []

    attachments_response = client.get(f"/api/ledgers/{ledger['id']}/attachments")
    assert attachments_response.status_code == 200, attachments_response.text
    assert attachments_response.json() == []
    assert not stored_path.exists()


def test_creating_draft_with_same_attachment_updates_existing_draft(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)

    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store", "Apple 3,40"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment = upload_response.json()["attachment"]

    first_draft_response = client.post(
        f"/api/ledgers/{ledger['id']}/expense-drafts",
        json={
            "attachment_id": attachment["id"],
            "payload_json": {
                "payer_mode": "single",
                "note": "First draft",
            },
        },
    )
    assert first_draft_response.status_code == 200, first_draft_response.text
    first_draft = first_draft_response.json()

    second_draft_response = client.post(
        f"/api/ledgers/{ledger['id']}/expense-drafts",
        json={
            "attachment_id": attachment["id"],
            "payload_json": {
                "payer_mode": "single",
                "note": "Updated draft",
            },
        },
    )
    assert second_draft_response.status_code == 200, second_draft_response.text
    second_draft = second_draft_response.json()

    assert second_draft["id"] == first_draft["id"]
    assert second_draft["payload_json"]["note"] == "Updated draft"

    drafts_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts")
    assert drafts_response.status_code == 200, drafts_response.text
    drafts = drafts_response.json()
    assert len(drafts) == 1
    assert drafts[0]["id"] == first_draft["id"]
    assert drafts[0]["payload_json"]["note"] == "Updated draft"


def test_expired_draft_cleanup_uses_updated_time_and_removes_attachment(client, db_session):
    initialize_superadmin(client)
    ledger = create_ledger(client, draft_auto_cleanup_enabled=True, draft_expiry_hours=1)

    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("draft_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment = upload_response.json()["attachment"]
    stored_path = Path(os.environ["BILLWEAVE_STORAGE_DIR"]) / attachment["file_path"]
    assert stored_path.exists()

    draft_response = client.post(
        f"/api/ledgers/{ledger['id']}/expense-drafts",
        json={
            "attachment_id": attachment["id"],
            "payload_json": {
                "payer_mode": "single",
                "note": "Old draft",
            },
        },
    )
    assert draft_response.status_code == 200, draft_response.text
    draft_id = draft_response.json()["id"]

    draft = db_session.get(ExpenseDraft, draft_id)
    ledger_model = db_session.get(Ledger, ledger["id"])
    assert draft is not None
    assert ledger_model is not None
    ledger_model.draft_auto_cleanup_enabled = True
    ledger_model.draft_expiry_hours = 1
    draft.updated_at = datetime.now(timezone.utc) - timedelta(hours=2)
    db_session.commit()

    removed = cleanup_expired_expense_drafts(db_session)
    assert removed == 1

    drafts_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts")
    assert drafts_response.status_code == 200, drafts_response.text
    assert drafts_response.json() == []

    attachments_response = client.get(f"/api/ledgers/{ledger['id']}/attachments")
    assert attachments_response.status_code == 200, attachments_response.text
    assert attachments_response.json() == []
    assert not stored_path.exists()


def test_creating_expense_from_draft_removes_draft(client):
    initialize_superadmin(client)
    enable_test_receipt_recognizer(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store", "Apple 3,40"])), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment = upload_response.json()["attachment"]

    parse_response = client.post(f"/api/ledgers/{ledger['id']}/attachments/{attachment['id']}/parse")
    assert parse_response.status_code == 200, parse_response.text
    parse_response = complete_receipt_job(client, ledger["id"], parse_response)
    receipt_job = parse_response.json()

    draft_response = client.post(
        f"/api/ledgers/{ledger['id']}/expense-drafts",
        json={
            "attachment_id": attachment["id"],
            "receipt_parse_job_id": receipt_job["id"],
            "payload_json": {
                "payer_mode": "single",
                "payer_member_id": alice["id"],
                "expense_date": "2026-04-01T09:30:00Z",
                "note": "Draft receipt expense",
            },
        },
    )
    assert draft_response.status_code == 200, draft_response.text
    draft_id = draft_response.json()["id"]

    create_response = client.post(
        f"/api/ledgers/{ledger['id']}/expenses",
        json={
            "draft_id": draft_id,
            "payer_mode": "single",
            "payer_member_id": alice["id"],
            "payers": [{"member_id": alice["id"], "amount_cents": 1000}],
            "expense_date": "2026-04-01T09:30:00Z",
            "note": "Saved from draft",
            "attachment_id": attachment["id"],
            "receipt_parse_job_id": receipt_job["id"],
            "source_type": "receipt_assisted",
            "shares": [
                {"member_id": alice["id"], "amount_cents": 500},
                {"member_id": bob["id"], "amount_cents": 500},
            ],
            "allocation_input": {
                "direct_shares": [
                    {"member_id": alice["id"], "amount_cents": 500},
                    {"member_id": bob["id"], "amount_cents": 500},
                ],
                "common_shares": [],
            },
        },
    )
    assert create_response.status_code == 200, create_response.text
    assert create_response.json()["attachment_id"] == attachment["id"]

    drafts_response = client.get(f"/api/ledgers/{ledger['id']}/expense-drafts")
    assert drafts_response.status_code == 200, drafts_response.text
    assert drafts_response.json() == []


def test_receipt_upload_uses_timestamped_stored_names(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)

    first_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("receipt.pdf", BytesIO(b"first"), "application/pdf")},
    )
    second_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("receipt.pdf", BytesIO(b"second"), "application/pdf")},
    )

    assert first_response.status_code == 200, first_response.text
    assert second_response.status_code == 200, second_response.text

    first_name = first_response.json()["attachment"]["stored_name"]
    second_name = second_response.json()["attachment"]["stored_name"]

    assert re.fullmatch(r"\d{8}T\d{6}\d{6}Z(?:_\d+)?\.pdf", first_name)
    assert re.fullmatch(r"\d{8}T\d{6}\d{6}Z(?:_\d+)?\.pdf", second_name)
    assert first_name != second_name


def test_attachment_file_is_served_inline_for_preview(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)

    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("receipt.pdf", BytesIO(b"%PDF-1.4 preview"), "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment_id = upload_response.json()["attachment"]["id"]

    file_response = client.get(f"/api/ledgers/{ledger['id']}/attachments/{attachment_id}/file")
    assert file_response.status_code == 200, file_response.text
    assert file_response.headers["content-type"].startswith("application/pdf")
    assert file_response.headers["content-disposition"].startswith("inline;")


def test_deleting_expense_removes_bound_receipt_and_file(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")

    file_stream = BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store"]))
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", file_stream, "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    upload_payload = upload_response.json()
    attachment = upload_payload["attachment"]
    stored_path = Path(os.environ["BILLWEAVE_STORAGE_DIR"]) / attachment["file_path"]
    assert stored_path.exists()

    expense = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 500},
            {"member_id": bob["id"], "amount_cents": 500},
        ],
        note="Receipt-bound expense",
        attachment_id=upload_payload["attachment"]["id"],
    )
    assert expense.status_code == 200, expense.text

    delete_response = client.delete(f"/api/ledgers/{ledger['id']}/expenses/{expense.json()['id']}")
    assert delete_response.status_code == 200, delete_response.text

    attachments_response = client.get(f"/api/ledgers/{ledger['id']}/attachments")
    assert attachments_response.status_code == 200
    assert attachments_response.json() == []
    assert not stored_path.exists()


def test_deleting_ledger_removes_receipt_files(client):
    initialize_superadmin(client)
    ledger = create_ledger(client)
    file_stream = BytesIO(build_test_pdf(["TOTAL 12.34", "2026-04-01", "Sample Store"]))
    upload_response = client.post(
        f"/api/ledgers/{ledger['id']}/attachments",
        files={"file": ("sample_receipt.pdf", file_stream, "application/pdf")},
    )
    assert upload_response.status_code == 200, upload_response.text
    attachment = upload_response.json()["attachment"]
    stored_path = Path(os.environ["BILLWEAVE_STORAGE_DIR"]) / attachment["file_path"]
    assert stored_path.exists()

    delete_response = client.delete(f"/api/ledgers/{ledger['id']}")
    assert delete_response.status_code == 200, delete_response.text
    assert not stored_path.exists()

    ledgers_response = client.get("/api/ledgers")
    assert ledgers_response.status_code == 200
    assert ledgers_response.json() == []


def test_ledger_preferences_are_user_specific(client):
    initialize_superadmin(client)
    first = create_ledger(client)

    second_response = client.post(
        "/api/ledgers",
        json={
            "name": "Travel",
            "currency": "CNY",
            "settlement_mode": "manual",
            "settlement_cycle": "manual",
            "visible_users": [{"user_id": 1, "access_role": "manager"}],
        },
    )
    assert second_response.status_code == 200, second_response.text
    second = second_response.json()

    archive_response = client.patch(
        f"/api/ledgers/{first['id']}/preferences",
        json={"is_archived": True},
    )
    assert archive_response.status_code == 200, archive_response.text
    assert archive_response.json()["is_archived"] is True

    pin_response = client.patch(
        f"/api/ledgers/{second['id']}/preferences",
        json={"is_pinned": True},
    )
    assert pin_response.status_code == 200, pin_response.text
    assert pin_response.json()["is_pinned"] is True

    ledgers_response = client.get("/api/ledgers")
    assert ledgers_response.status_code == 200, ledgers_response.text
    ledgers = ledgers_response.json()
    assert [ledger["name"] for ledger in ledgers] == ["Travel", "Household"]
    assert ledgers[0]["is_pinned"] is True
    assert ledgers[0]["is_archived"] is False
    assert ledgers[1]["is_archived"] is True

    unarchive_response = client.patch(
        f"/api/ledgers/{first['id']}/preferences",
        json={"is_archived": False},
    )
    assert unarchive_response.status_code == 200, unarchive_response.text
    assert unarchive_response.json()["is_archived"] is False


def test_scheduled_settlement_draft_is_not_duplicated(client, db_session):
    initialize_superadmin(client)
    ledger = create_ledger(client, settlement_mode="scheduled", settlement_cycle="monthly", settlement_day=1)
    alice = create_member(client, ledger["id"], "Alice")
    bob = create_member(client, ledger["id"], "Bob")
    valid = create_expense(
        client,
        ledger["id"],
        alice["id"],
        [
            {"member_id": alice["id"], "amount_cents": 100000},
            {"member_id": bob["id"], "amount_cents": 100000},
        ],
        note="Rent",
    )
    assert valid.status_code == 200

    first = generate_due_draft_batches(db_session, today=date(2026, 4, 1))
    second = generate_due_draft_batches(db_session, today=date(2026, 4, 1))
    assert first == 1
    assert second == 0

    batches = client.get(f"/api/ledgers/{ledger['id']}/settlement-batches")
    assert batches.status_code == 200
    assert len(batches.json()) == 1


def test_superadmin_only_sees_ledgers_with_explicit_access(client):
    initialize_superadmin(client)
    create_user_response = client.post(
        "/api/users",
        json={"username": "alice", "password": "password123", "permission_group": "user"},
    )
    assert create_user_response.status_code == 200, create_user_response.text
    alice = create_user_response.json()

    client.post("/api/auth/logout")
    login(client, "alice", "password123")
    create_ledger(client, visible_user_ids=[alice["id"]])

    client.post("/api/auth/logout")
    login(client, "admin", "password123")
    ledgers_response = client.get("/api/ledgers")
    assert ledgers_response.status_code == 200, ledgers_response.text
    assert ledgers_response.json() == []


def test_non_owner_manager_cannot_edit_manager_access_rows(client):
    initialize_superadmin(client)
    alice_response = client.post(
        "/api/users",
        json={"username": "alice", "password": "password123", "permission_group": "user"},
    )
    bob_response = client.post(
        "/api/users",
        json={"username": "bob", "password": "password123", "permission_group": "user"},
    )
    charlie_response = client.post(
        "/api/users",
        json={"username": "charlie", "password": "password123", "permission_group": "user"},
    )
    assert alice_response.status_code == 200, alice_response.text
    assert bob_response.status_code == 200, bob_response.text
    assert charlie_response.status_code == 200, charlie_response.text
    alice = alice_response.json()
    bob = bob_response.json()
    charlie = charlie_response.json()

    ledger = create_ledger(client, visible_user_ids=[1, alice["id"], bob["id"], charlie["id"]])

    client.post("/api/auth/logout")
    login(client, "alice", "password123")

    demote_manager_response = client.put(
        f"/api/ledgers/{ledger['id']}/access",
        json={
            "visible_users": [
                {"user_id": 1, "access_role": "manager"},
                {"user_id": alice["id"], "access_role": "manager"},
                {"user_id": bob["id"], "access_role": "viewer"},
                {"user_id": charlie["id"], "access_role": "manager"},
            ]
        },
    )
    assert demote_manager_response.status_code == 403, demote_manager_response.text

    edit_self_response = client.put(
        f"/api/ledgers/{ledger['id']}/access",
        json={
            "visible_users": [
                {"user_id": 1, "access_role": "manager"},
                {"user_id": alice["id"], "access_role": "editor"},
                {"user_id": bob["id"], "access_role": "manager"},
                {"user_id": charlie["id"], "access_role": "viewer"},
            ]
        },
    )
    assert edit_self_response.status_code == 403, edit_self_response.text
