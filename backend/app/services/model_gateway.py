from __future__ import annotations

import asyncio
import base64
import json
import os
import time
import uuid
from threading import BoundedSemaphore, RLock
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from email.utils import parsedate_to_datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.config import get_settings
from backend.app.core.network_policy import NetworkTargetError, validate_network_target
from backend.app.core.secret_store import decrypt_json, decrypt_secret
from backend.app.models.enums import ModelUsageStatus
from backend.app.models.model_provider import ModelPluginGrant, ModelProfile, ModelProviderConnection, ModelUsageRecord
from backend.app.models.user import User
from backend.app.services.model_provider_service import list_available_model_profiles


class ModelGatewayError(RuntimeError):
    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class ModelGenerateRequest:
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] | None = None
    tool_choice: str | dict[str, Any] | None = None
    response_format: dict[str, Any] | None = None
    parameters: dict[str, Any] = field(default_factory=dict)
    operation_id: str | None = None
    include_raw_exchange: bool = False


@dataclass(frozen=True)
class ModelGenerateResponse:
    content: str | None
    tool_calls: list[dict[str, Any]]
    finish_reason: str | None
    usage: dict[str, int | None]
    estimated_cost: Decimal | None
    raw_response_id: str | None
    model_profile_id: int
    model_profile_revision: int
    raw_request: dict[str, Any] | None = None
    raw_response: dict[str, Any] | None = None


_semaphores: dict[int, tuple[int, BoundedSemaphore]] = {}
_semaphores_lock = RLock()
_RETRYABLE_STATUS = {429, 502, 503, 504}
_PROTECTED_BODY_FIELDS = {"model", "messages", "tools", "tool_choice", "response_format", "stream"}
_ONE_PIXEL_PNG = base64.b64encode(
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDAT\x08\xd7c\xf8\xcf\xc0\xf0\x1f\x00\x05\x00\x01\xff\x89\x99=\x1d\x00\x00\x00\x00IEND\xaeB`\x82"
).decode("ascii")


async def generate_model_response(
    db: Session,
    *,
    requesting_user: User,
    plugin_id: str,
    model_profile_id: int,
    request: ModelGenerateRequest,
) -> ModelGenerateResponse:
    profile, grant = _resolve_authorized_profile(db, requesting_user, plugin_id, model_profile_id)
    operation_id = request.operation_id or uuid.uuid4().hex
    _validate_request_payload(request)
    _enforce_limits(db, profile, grant, requesting_user.id, plugin_id)
    semaphore = _get_semaphore(profile.id, profile.max_concurrency)
    acquired = await asyncio.to_thread(semaphore.acquire, True, profile.queue_timeout_seconds)
    if not acquired:
        raise ModelGatewayError("error.model.queue_timeout")
    operation_started = time.perf_counter()
    try:
        response = await _send_with_retries(
            db,
            profile=profile,
            requesting_user_id=requesting_user.id,
            plugin_id=plugin_id,
            operation_id=operation_id,
            request=request,
        )
        _record_operation_usage(
            db,
            profile,
            requesting_user.id,
            plugin_id,
            operation_id,
            status_value=ModelUsageStatus.SUCCEEDED,
            latency_ms=int((time.perf_counter() - operation_started) * 1000),
        )
        return response
    except ModelGatewayError as exc:
        _record_operation_usage(
            db,
            profile,
            requesting_user.id,
            plugin_id,
            operation_id,
            status_value=ModelUsageStatus.FAILED,
            error_code=exc.code,
            latency_ms=int((time.perf_counter() - operation_started) * 1000),
        )
        raise
    finally:
        semaphore.release()


async def fetch_provider_models(connection: ModelProviderConnection) -> tuple[list[str], dict[str, dict[str, str]]]:
    payload = await _provider_request(connection, connection.models_path, method="GET")
    entries = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(entries, list):
        raise ModelGatewayError("error.model.invalid_models_response")
    models = {
        item["id"]: item
        for item in entries
        if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]
    }
    return sorted(models), {model_id: _infer_catalog_capabilities(item) for model_id, item in models.items()}


def _infer_catalog_capabilities(item: dict[str, Any]) -> dict[str, str]:
    capabilities = {"vision": "unknown", "tools": "unknown", "json_schema": "unknown"}
    explicit = item.get("capabilities")
    if isinstance(explicit, dict):
        for key, aliases in {
            "vision": ("vision", "image_input", "images"),
            "tools": ("tools", "tool_calling", "function_calling"),
            "json_schema": ("json_schema", "structured_outputs", "response_format"),
        }.items():
            value = next((explicit.get(alias) for alias in aliases if alias in explicit), None)
            if isinstance(value, bool):
                capabilities[key] = "supported" if value else "unsupported"

    metadata_parts: list[str] = []
    for field_name in ("supported_modalities", "input_modalities", "supported_features"):
        value = item.get(field_name)
        if isinstance(value, list):
            metadata_parts.extend(str(part).lower() for part in value)
    architecture = item.get("architecture")
    if isinstance(architecture, dict):
        for field_name in ("input_modalities", "modalities"):
            value = architecture.get(field_name)
            if isinstance(value, list):
                metadata_parts.extend(str(part).lower() for part in value)
    metadata = set(metadata_parts)
    if capabilities["vision"] == "unknown" and metadata.intersection({"image", "images", "vision"}):
        capabilities["vision"] = "supported"
    if capabilities["tools"] == "unknown" and metadata.intersection({"tools", "tool_calling", "function_calling"}):
        capabilities["tools"] = "supported"
    if capabilities["json_schema"] == "unknown" and metadata.intersection(
        {"json_schema", "structured_outputs", "response_format"}
    ):
        capabilities["json_schema"] = "supported"
    return capabilities


async def test_model_profile(profile: ModelProfile, kind: str) -> tuple[str, int]:
    started = time.perf_counter()
    messages: list[dict[str, Any]]
    tools = None
    tool_choice = None
    response_format = None
    if kind == "vision":
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "Reply with the dominant color in this image."},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{_ONE_PIXEL_PNG}"}},
                ],
            }
        ]
    elif kind == "tools":
        messages = [{"role": "user", "content": "Submit the number 7 using the provided tool."}]
        tools = [
            {
                "type": "function",
                "function": {
                    "name": "submit_test_result",
                    "description": "Submit the fixed test result.",
                    "parameters": {
                        "type": "object",
                        "properties": {"value": {"type": "integer", "const": 7}},
                        "required": ["value"],
                        "additionalProperties": False,
                    },
                },
            }
        ]
        tool_choice = {"type": "function", "function": {"name": "submit_test_result"}}
    elif kind == "json_schema":
        messages = [{"role": "user", "content": "Return the number 7."}]
        response_format = {
            "type": "json_schema",
            "json_schema": {
                "name": "test_result",
                "strict": True,
                "schema": {
                    "type": "object",
                    "properties": {"value": {"type": "integer", "const": 7}},
                    "required": ["value"],
                    "additionalProperties": False,
                },
            },
        }
    else:
        messages = [{"role": "user", "content": "Reply with PONG only."}]
    body: dict[str, Any] = {
        "model": profile.model_id,
        "messages": messages,
        "stream": False,
        "max_tokens": 64,
    }
    if tools:
        body["tools"] = tools
        body["tool_choice"] = tool_choice
    if response_format:
        body["response_format"] = response_format
    payload = await _provider_request(
        profile.connection,
        profile.connection.chat_completions_path,
        json_body=body,
        timeout=httpx.Timeout(profile.read_timeout_seconds, connect=profile.connect_timeout_seconds),
    )
    choices = payload.get("choices") if isinstance(payload, dict) else None
    if not isinstance(choices, list) or not choices:
        raise ModelGatewayError("error.model.invalid_chat_response")
    message = choices[0].get("message") if isinstance(choices[0], dict) else None
    if not isinstance(message, dict):
        raise ModelGatewayError("error.model.invalid_chat_response")
    if kind == "tools":
        tool_calls = message.get("tool_calls")
        if not isinstance(tool_calls, list) or not tool_calls:
            raise ModelGatewayError("error.model.tool_test_failed")
        function = tool_calls[0].get("function") if isinstance(tool_calls[0], dict) else None
        try:
            arguments = json.loads(function.get("arguments", "")) if isinstance(function, dict) else None
        except (TypeError, ValueError):
            arguments = None
        if not isinstance(function, dict) or function.get("name") != "submit_test_result" or arguments != {"value": 7}:
            raise ModelGatewayError("error.model.tool_test_failed")
    elif kind == "json_schema":
        try:
            content = json.loads(message.get("content", ""))
        except (TypeError, ValueError):
            content = None
        if content != {"value": 7}:
            raise ModelGatewayError("error.model.json_schema_test_failed")
    elif not isinstance(message.get("content"), str) or not message["content"].strip():
        raise ModelGatewayError("error.model.invalid_chat_response")
    return "Model test completed.", int((time.perf_counter() - started) * 1000)


def record_model_test_request(
    db: Session,
    profile: ModelProfile,
    user_id: int,
    *,
    succeeded: bool,
    latency_ms: int | None,
    error_code: str | None = None,
) -> None:
    _record_usage(
        db,
        profile,
        user_id,
        "__model_test__",
        uuid.uuid4().hex,
        usage_kind="request",
        status_value=ModelUsageStatus.SUCCEEDED if succeeded else ModelUsageStatus.FAILED,
        latency_ms=latency_ms,
        error_code=error_code,
    )


async def _send_with_retries(
    db: Session,
    *,
    profile: ModelProfile,
    requesting_user_id: int,
    plugin_id: str,
    operation_id: str,
    request: ModelGenerateRequest,
) -> ModelGenerateResponse:
    body = _build_request_body(profile, request)
    total_retries = max(profile.connect_retries, profile.http_retries, profile.read_timeout_retries)
    attempt = 0
    while True:
        request_started = time.perf_counter()
        try:
            payload = await _provider_request(
                profile.connection,
                profile.connection.chat_completions_path,
                json_body=body,
                timeout=httpx.Timeout(profile.read_timeout_seconds, connect=profile.connect_timeout_seconds),
            )
            response = _parse_chat_response(
                profile,
                payload,
                raw_request=body if request.include_raw_exchange else None,
                include_raw_response=request.include_raw_exchange,
            )
            _record_usage(
                db,
                profile,
                requesting_user_id,
                plugin_id,
                operation_id,
                usage_kind="request",
                status_value=ModelUsageStatus.SUCCEEDED,
                usage=response.usage,
                estimated_cost=response.estimated_cost,
                latency_ms=int((time.perf_counter() - request_started) * 1000),
                retry_count=attempt,
            )
            return response
        except _RetryableModelError as exc:
            _record_usage(
                db,
                profile,
                requesting_user_id,
                plugin_id,
                operation_id,
                usage_kind="request",
                status_value=ModelUsageStatus.FAILED,
                error_code=exc.code,
                latency_ms=int((time.perf_counter() - request_started) * 1000),
                retry_count=attempt,
            )
            allowed_retries = _allowed_retries(profile, exc.kind)
            if attempt >= allowed_retries or attempt >= total_retries:
                raise ModelGatewayError(exc.code) from exc
            attempt += 1
            await asyncio.sleep(exc.retry_after_seconds or min(2 ** (attempt - 1), 30))
        except ModelGatewayError:
            raise


async def _provider_request(
    connection: ModelProviderConnection,
    path: str,
    *,
    method: str = "POST",
    json_body: dict[str, Any] | None = None,
    timeout: httpx.Timeout | None = None,
) -> dict[str, Any]:
    try:
        base_url = await validate_network_target(
            connection.base_url,
            allow_private_network=connection.allow_private_network,
            allow_insecure_http=connection.allow_insecure_http,
        )
    except NetworkTargetError as exc:
        raise ModelGatewayError("error.model.network_target_blocked", str(exc)) from exc
    headers = {"Accept": "application/json"}
    api_key = os.getenv(connection.api_key_env_var) if connection.api_key_env_var else None
    api_key = api_key or decrypt_secret(connection.api_key_encrypted)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    headers.update({str(key): str(value) for key, value in decrypt_json(connection.custom_headers_encrypted).items()})
    url = f"{base_url.rstrip('/')}/{path.lstrip('/')}"
    try:
        async with httpx.AsyncClient(
            timeout=timeout or httpx.Timeout(60, connect=20),
            verify=connection.verify_tls,
            follow_redirects=False,
        ) as client:
            response = await client.request(method, url, headers=headers, json=json_body)
    except httpx.ConnectError as exc:
        raise _RetryableModelError("error.model.connect_failed", "connect") from exc
    except httpx.ReadTimeout as exc:
        raise _RetryableModelError("error.model.read_timeout", "read_timeout") from exc
    except httpx.HTTPError as exc:
        raise ModelGatewayError("error.model.request_failed", str(exc)) from exc
    if response.status_code in _RETRYABLE_STATUS:
        raise _RetryableModelError(
            "error.model.provider_temporarily_unavailable",
            "http",
            retry_after_seconds=_parse_retry_after(response.headers.get("retry-after")),
        )
    if response.is_redirect:
        raise ModelGatewayError("error.model.redirect_not_allowed")
    if response.status_code >= 400:
        raise ModelGatewayError("error.model.provider_rejected_request", f"Provider returned HTTP {response.status_code}.")
    try:
        payload = response.json()
    except ValueError as exc:
        raise ModelGatewayError("error.model.invalid_json_response") from exc
    if not isinstance(payload, dict):
        raise ModelGatewayError("error.model.invalid_json_response")
    return payload


def _resolve_authorized_profile(
    db: Session,
    user: User,
    plugin_id: str,
    model_profile_id: int,
) -> tuple[ModelProfile, ModelPluginGrant]:
    if not any(item.id == model_profile_id for item in list_available_model_profiles(db, user, plugin_id)):
        raise ModelGatewayError("error.model.profile_unavailable")
    profile = db.scalar(
        select(ModelProfile)
        .options(selectinload(ModelProfile.connection))
        .where(ModelProfile.id == model_profile_id)
    )
    grant = db.scalar(
        select(ModelPluginGrant).where(
            ModelPluginGrant.model_profile_id == model_profile_id,
            ModelPluginGrant.plugin_id == plugin_id,
        )
    )
    if profile is None or grant is None:
        raise ModelGatewayError("error.model.profile_unavailable")
    return profile, grant


def _build_request_body(profile: ModelProfile, request: ModelGenerateRequest) -> dict[str, Any]:
    parameters = dict(profile.default_parameters or {})
    parameters.update(profile.extra_body or {})
    parameters.update(request.parameters)
    for protected in _PROTECTED_BODY_FIELDS:
        parameters.pop(protected, None)
    body: dict[str, Any] = {
        **parameters,
        "model": profile.model_id,
        "messages": request.messages,
        "stream": False,
    }
    if request.tools is not None:
        body["tools"] = request.tools
    if request.tool_choice is not None:
        body["tool_choice"] = request.tool_choice
    if request.response_format is not None:
        body["response_format"] = request.response_format
    return body


def _parse_chat_response(
    profile: ModelProfile,
    payload: dict[str, Any],
    *,
    raw_request: dict[str, Any] | None = None,
    include_raw_response: bool = False,
) -> ModelGenerateResponse:
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise ModelGatewayError("error.model.invalid_chat_response")
    choice = choices[0]
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    content = message.get("content") if isinstance(message.get("content"), str) else None
    tool_calls = message.get("tool_calls") if isinstance(message.get("tool_calls"), list) else []
    usage_payload = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    input_tokens = _optional_int(usage_payload.get("prompt_tokens") or usage_payload.get("input_tokens"))
    output_tokens = _optional_int(usage_payload.get("completion_tokens") or usage_payload.get("output_tokens"))
    cached_tokens = None
    details = usage_payload.get("prompt_tokens_details") or usage_payload.get("input_tokens_details")
    if isinstance(details, dict):
        cached_tokens = _optional_int(details.get("cached_tokens"))
    usage = {
        "input_tokens": input_tokens,
        "cached_input_tokens": cached_tokens,
        "output_tokens": output_tokens,
    }
    estimated_cost = _estimate_cost(profile, usage)
    return ModelGenerateResponse(
        content=content,
        tool_calls=[item for item in tool_calls if isinstance(item, dict)],
        finish_reason=choice.get("finish_reason") if isinstance(choice.get("finish_reason"), str) else None,
        usage=usage,
        estimated_cost=estimated_cost,
        raw_response_id=payload.get("id") if isinstance(payload.get("id"), str) else None,
        model_profile_id=profile.id,
        model_profile_revision=profile.revision,
        raw_request=raw_request,
        raw_response=payload if include_raw_response else None,
    )


def _validate_request_payload(request: ModelGenerateRequest) -> None:
    if not request.messages:
        raise ModelGatewayError("error.model.messages_required")
    for message in request.messages:
        content = message.get("content")
        parts = content if isinstance(content, list) else []
        for part in parts:
            if not isinstance(part, dict) or part.get("type") != "image_url":
                continue
            image = part.get("image_url")
            url = image.get("url") if isinstance(image, dict) else None
            if not isinstance(url, str) or not url.startswith("data:image/"):
                raise ModelGatewayError("error.model.inline_images_only")


def _enforce_limits(
    db: Session,
    profile: ModelProfile,
    grant: ModelPluginGrant,
    user_id: int,
    plugin_id: str,
) -> None:
    start = _daily_start_utc()
    request_count = _usage_count(db, profile.id, start, usage_kind="request")
    operation_count = _usage_count(db, profile.id, start, usage_kind="operation")
    total_tokens, total_cost = _usage_totals(db, profile.id, start)
    if profile.daily_request_limit is not None and request_count >= profile.daily_request_limit:
        raise ModelGatewayError("error.model.daily_request_limit")
    if profile.daily_operation_limit is not None and operation_count >= profile.daily_operation_limit:
        raise ModelGatewayError("error.model.daily_operation_limit")
    if profile.daily_token_limit is not None and total_tokens >= profile.daily_token_limit:
        raise ModelGatewayError("error.model.daily_token_limit")
    if profile.daily_cost_limit is not None and total_cost >= profile.daily_cost_limit:
        raise ModelGatewayError("error.model.daily_cost_limit")
    plugin_requests = _usage_count(db, profile.id, start, usage_kind="request", plugin_id=plugin_id)
    plugin_operations = _usage_count(db, profile.id, start, usage_kind="operation", plugin_id=plugin_id)
    plugin_tokens, plugin_cost = _usage_totals(db, profile.id, start, plugin_id=plugin_id)
    if grant.daily_request_limit is not None and plugin_requests >= grant.daily_request_limit:
        raise ModelGatewayError("error.model.plugin_request_limit")
    if grant.daily_operation_limit is not None and plugin_operations >= grant.daily_operation_limit:
        raise ModelGatewayError("error.model.plugin_operation_limit")
    if grant.daily_token_limit is not None and plugin_tokens >= grant.daily_token_limit:
        raise ModelGatewayError("error.model.plugin_token_limit")
    if grant.daily_cost_limit is not None and plugin_cost >= grant.daily_cost_limit:
        raise ModelGatewayError("error.model.plugin_cost_limit")
    user_requests = _usage_count(db, profile.id, start, usage_kind="request", plugin_id=plugin_id, user_id=user_id)
    user_operations = _usage_count(db, profile.id, start, usage_kind="operation", plugin_id=plugin_id, user_id=user_id)
    user_tokens, user_cost = _usage_totals(db, profile.id, start, plugin_id=plugin_id, user_id=user_id)
    if grant.per_user_daily_request_limit is not None and user_requests >= grant.per_user_daily_request_limit:
        raise ModelGatewayError("error.model.user_request_limit")
    if grant.per_user_daily_operation_limit is not None and user_operations >= grant.per_user_daily_operation_limit:
        raise ModelGatewayError("error.model.user_operation_limit")
    if grant.per_user_daily_token_limit is not None and user_tokens >= grant.per_user_daily_token_limit:
        raise ModelGatewayError("error.model.user_token_limit")
    if grant.per_user_daily_cost_limit is not None and user_cost >= grant.per_user_daily_cost_limit:
        raise ModelGatewayError("error.model.user_cost_limit")
    if profile.requests_per_minute is not None:
        minute_count = _usage_count(
            db,
            profile.id,
            datetime.now(UTC) - timedelta(minutes=1),
            usage_kind="request",
        )
        if minute_count >= profile.requests_per_minute:
            raise ModelGatewayError("error.model.requests_per_minute_limit")


def _usage_count(
    db: Session,
    profile_id: int,
    start: datetime,
    *,
    usage_kind: str,
    plugin_id: str | None = None,
    user_id: int | None = None,
) -> int:
    statement = select(func.count(ModelUsageRecord.id)).where(
        ModelUsageRecord.model_profile_id == profile_id,
        ModelUsageRecord.created_at >= start,
        ModelUsageRecord.usage_kind == usage_kind,
    )
    if plugin_id is not None:
        statement = statement.where(ModelUsageRecord.plugin_id == plugin_id)
    if user_id is not None:
        statement = statement.where(ModelUsageRecord.requesting_user_id == user_id)
    return int(db.scalar(statement) or 0)


def _record_usage(
    db: Session,
    profile: ModelProfile,
    user_id: int,
    plugin_id: str,
    operation_id: str,
    *,
    usage_kind: str,
    status_value: ModelUsageStatus,
    usage: dict[str, int | None] | None = None,
    estimated_cost: Decimal | None = None,
    latency_ms: int | None = None,
    retry_count: int = 0,
    error_code: str | None = None,
) -> None:
    usage = usage or {}
    db.add(
        ModelUsageRecord(
            model_profile_id=profile.id,
            requesting_user_id=user_id,
            plugin_id=plugin_id,
            operation_id=operation_id,
            usage_kind=usage_kind,
            status=status_value,
            provider_name_snapshot=profile.connection.name,
            profile_name_snapshot=profile.name,
            model_id_snapshot=profile.model_id,
            input_tokens=usage.get("input_tokens"),
            cached_input_tokens=usage.get("cached_input_tokens"),
            output_tokens=usage.get("output_tokens"),
            estimated_cost=estimated_cost,
            latency_ms=latency_ms,
            retry_count=retry_count,
            error_code=error_code,
            created_at=datetime.now(UTC),
        )
    )
    db.commit()


def _record_operation_usage(
    db: Session,
    profile: ModelProfile,
    user_id: int,
    plugin_id: str,
    operation_id: str,
    *,
    status_value: ModelUsageStatus,
    latency_ms: int | None = None,
    error_code: str | None = None,
) -> None:
    record = db.scalar(
        select(ModelUsageRecord).where(
            ModelUsageRecord.model_profile_id == profile.id,
            ModelUsageRecord.requesting_user_id == user_id,
            ModelUsageRecord.plugin_id == plugin_id,
            ModelUsageRecord.operation_id == operation_id,
            ModelUsageRecord.usage_kind == "operation",
        )
    )
    if record is None:
        _record_usage(
            db,
            profile,
            user_id,
            plugin_id,
            operation_id,
            usage_kind="operation",
            status_value=status_value,
            latency_ms=latency_ms,
            error_code=error_code,
        )
        return
    record.status = status_value
    record.latency_ms = latency_ms
    record.error_code = error_code
    db.commit()


def _usage_totals(
    db: Session,
    profile_id: int,
    start: datetime,
    *,
    plugin_id: str | None = None,
    user_id: int | None = None,
) -> tuple[int, Decimal]:
    statement = select(
        func.coalesce(func.sum(func.coalesce(ModelUsageRecord.input_tokens, 0) + func.coalesce(ModelUsageRecord.output_tokens, 0)), 0),
        func.coalesce(func.sum(ModelUsageRecord.estimated_cost), 0),
    ).where(
        ModelUsageRecord.model_profile_id == profile_id,
        ModelUsageRecord.created_at >= start,
        ModelUsageRecord.usage_kind == "request",
    )
    if plugin_id is not None:
        statement = statement.where(ModelUsageRecord.plugin_id == plugin_id)
    if user_id is not None:
        statement = statement.where(ModelUsageRecord.requesting_user_id == user_id)
    token_total, cost_total = db.execute(statement).one()
    return int(token_total or 0), Decimal(cost_total or 0)


def _get_semaphore(profile_id: int, concurrency: int) -> BoundedSemaphore:
    with _semaphores_lock:
        current = _semaphores.get(profile_id)
        if current is None or current[0] != concurrency:
            current = (concurrency, BoundedSemaphore(concurrency))
            _semaphores[profile_id] = current
        return current[1]


def _estimate_cost(profile: ModelProfile, usage: dict[str, int | None]) -> Decimal | None:
    if profile.input_price_per_million is None or profile.output_price_per_million is None:
        return None
    input_tokens = Decimal(usage.get("input_tokens") or 0)
    cached_tokens = Decimal(usage.get("cached_input_tokens") or 0)
    output_tokens = Decimal(usage.get("output_tokens") or 0)
    uncached_tokens = max(input_tokens - cached_tokens, Decimal(0))
    cached_price = profile.cached_input_price_per_million or profile.input_price_per_million
    return (
        uncached_tokens * profile.input_price_per_million
        + cached_tokens * cached_price
        + output_tokens * profile.output_price_per_million
    ) / Decimal(1_000_000)


def _daily_start_utc() -> datetime:
    try:
        zone = ZoneInfo(get_settings().model_daily_timezone)
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("UTC")
    local_now = datetime.now(zone)
    local_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    return local_start.astimezone(UTC)


def _allowed_retries(profile: ModelProfile, kind: str) -> int:
    if kind == "connect":
        return profile.connect_retries
    if kind == "read_timeout":
        return profile.read_timeout_retries
    return profile.http_retries


def _parse_retry_after(value: str | None) -> float | None:
    if not value:
        return None
    try:
        return min(max(float(value), 0), 60)
    except ValueError:
        try:
            parsed = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return min(max((parsed - datetime.now(UTC)).total_seconds(), 0), 60)


def _optional_int(value: Any) -> int | None:
    return int(value) if isinstance(value, (int, float)) else None


class _RetryableModelError(RuntimeError):
    def __init__(self, code: str, kind: str, retry_after_seconds: float | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.kind = kind
        self.retry_after_seconds = retry_after_seconds
