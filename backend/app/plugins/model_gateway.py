from __future__ import annotations

import asyncio
from dataclasses import asdict
from typing import Any

from fastapi import HTTPException
from backend.app.core.database import SessionLocal
from backend.app.models.user import User
from backend.app.plugins.contracts import PluginModelRequest, PluginModelResponse
from backend.app.services.model_gateway import (
    ModelGatewayError,
    ModelGenerateRequest,
    generate_model_response,
)
from backend.app.services.model_provider_service import (
    assert_external_data_consent,
    list_available_model_profiles,
    resolve_available_model_profile_id,
)


class HostPluginModelGateway:
    """Bound host service that prevents plugins from impersonating another plugin."""

    def __init__(self, plugin_id: str, *, resource_enabled: bool = True) -> None:
        self._plugin_id = plugin_id
        self._resource_enabled = resource_enabled

    def _require_resource(self) -> None:
        if not self._resource_enabled:
            raise ModelGatewayError("error.plugin.resource_not_declared")

    def list_available(self, requesting_user_id: int) -> tuple[dict[str, Any], ...]:
        self._require_resource()
        with SessionLocal() as db:
            user = db.get(User, requesting_user_id)
            if user is None or not user.is_active:
                raise ModelGatewayError("error.model.user_not_found")
            return tuple(item.model_dump(mode="json") for item in list_available_model_profiles(db, user, self._plugin_id))

    def generate(
        self,
        requesting_user_id: int,
        request: PluginModelRequest,
        *,
        model_profile_id: int | None = None,
    ) -> PluginModelResponse:
        self._require_resource()
        with SessionLocal() as db:
            user = db.get(User, requesting_user_id)
            if user is None or not user.is_active:
                raise ModelGatewayError("error.model.user_not_found")
            try:
                selected_profile_id = resolve_available_model_profile_id(
                    db,
                    user,
                    self._plugin_id,
                    requested_profile_id=model_profile_id,
                )
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, dict) else {}
                code = detail.get("code") if isinstance(detail.get("code"), str) else "error.model.profile_unavailable"
                raise ModelGatewayError(code) from exc
            try:
                assert_external_data_consent(db, user, self._plugin_id, selected_profile_id)
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, dict) else {}
                code = detail.get("code") if isinstance(detail.get("code"), str) else "error.model.external_data_consent_required"
                raise ModelGatewayError(code) from exc
            response = asyncio.run(
                generate_model_response(
                    db,
                    requesting_user=user,
                    plugin_id=self._plugin_id,
                    model_profile_id=selected_profile_id,
                    request=ModelGenerateRequest(
                        messages=request.messages,
                        tools=request.tools,
                        tool_choice=request.tool_choice,
                        response_format=request.response_format,
                        parameters=request.parameters or {},
                        operation_id=request.operation_id,
                        include_raw_exchange=request.include_raw_exchange,
                    ),
                )
            )
            payload = asdict(response)
            payload["estimated_cost"] = str(response.estimated_cost) if response.estimated_cost is not None else None
            payload.pop("raw_response_id", None)
            return PluginModelResponse(**payload)
