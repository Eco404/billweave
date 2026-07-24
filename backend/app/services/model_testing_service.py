from __future__ import annotations

import time

from sqlalchemy.orm import Session

from backend.app.core.security import utcnow
from backend.app.models.enums import ModelTestStatus
from backend.app.models.model_provider import ModelProfile, ModelProviderTestResult
from backend.app.models.user import User
from backend.app.schemas.model_provider import ModelCatalogRead, ModelTestResultRead
from backend.app.services.model_gateway import (
    ModelGatewayError,
    fetch_provider_models,
    record_model_test_request,
    test_model_profile,
)
from backend.app.services.model_provider_service import get_managed_connection, get_managed_profile


async def fetch_models_for_connection(
    db: Session,
    actor: User,
    connection_id: int,
    *,
    shared: bool,
) -> ModelCatalogRead:
    connection = get_managed_connection(db, actor, connection_id, shared=shared)
    model_ids, raw_capabilities = await fetch_provider_models(connection)
    return ModelCatalogRead(model_ids=model_ids, raw_capabilities=raw_capabilities)


async def run_profile_test(
    db: Session,
    actor: User,
    profile_id: int,
    kind: str,
    *,
    shared: bool,
) -> ModelTestResultRead:
    profile = get_managed_profile(db, actor, profile_id, shared=shared)
    if kind == "capability":
        return await _run_capability_test(db, actor, profile)
    test_started = time.perf_counter()
    try:
        message, latency_ms = await test_model_profile(profile, kind)
        status_value = ModelTestStatus.PASSED
        if kind in {"vision", "tools", "json_schema"}:
            profile.fetched_capabilities = {**(profile.fetched_capabilities or {}), kind: "supported"}
        error_code = None
    except ModelGatewayError as exc:
        message = exc.code
        latency_ms = int((time.perf_counter() - test_started) * 1000)
        status_value = ModelTestStatus.FAILED
        if kind in {"vision", "tools", "json_schema"}:
            profile.fetched_capabilities = {**(profile.fetched_capabilities or {}), kind: "unsupported"}
        error_code = exc.code
    record_model_test_request(
        db,
        profile,
        actor.id,
        succeeded=status_value == ModelTestStatus.PASSED,
        latency_ms=latency_ms,
        error_code=error_code,
    )
    db.add(
        ModelProviderTestResult(
            connection_id=profile.connection_id,
            model_profile_id=profile.id,
            plugin_id=None,
            test_kind=kind,
            status=status_value,
            connection_revision=profile.connection.revision,
            profile_revision=profile.revision,
            plugin_version=None,
            details={"message": message, "latency_ms": latency_ms},
            tested_by_user_id=actor.id,
            created_at=utcnow(),
        )
    )
    db.commit()
    return ModelTestResultRead(kind=kind, status=status_value.value, message=message, latency_ms=latency_ms)


async def _run_capability_test(
    db: Session,
    actor: User,
    profile: ModelProfile,
) -> ModelTestResultRead:
    outcomes: dict[str, str] = {}
    total_latency = 0
    for capability in ("vision", "tools", "json_schema"):
        try:
            _, latency_ms = await test_model_profile(profile, capability)
        except ModelGatewayError:
            outcomes[capability] = "unsupported"
        else:
            outcomes[capability] = "supported"
            total_latency += latency_ms

    profile.fetched_capabilities = {**(profile.fetched_capabilities or {}), **outcomes}
    passed = outcomes["vision"] == "supported"
    status_value = ModelTestStatus.PASSED if passed else ModelTestStatus.FAILED
    message = "model.capability_test_passed" if passed else "error.model.capability_test_failed"
    record_model_test_request(
        db,
        profile,
        actor.id,
        succeeded=passed,
        latency_ms=total_latency or None,
        error_code=None if passed else message,
    )
    db.add(
        ModelProviderTestResult(
            connection_id=profile.connection_id,
            model_profile_id=profile.id,
            plugin_id=None,
            test_kind="capability",
            status=status_value,
            connection_revision=profile.connection.revision,
            profile_revision=profile.revision,
            plugin_version=None,
            details={"message": message, "capabilities": outcomes, "latency_ms": total_latency or None},
            tested_by_user_id=actor.id,
            created_at=utcnow(),
        )
    )
    db.commit()
    return ModelTestResultRead(
        kind="capability",
        status=status_value.value,
        message=message,
        latency_ms=total_latency or None,
    )
