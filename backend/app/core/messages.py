from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from fastapi import HTTPException

from backend.app.schemas.common import MessageDescriptor


def build_message(code: str, **params: str | int | float | bool | None) -> MessageDescriptor:
    return MessageDescriptor(code=code, params=params)


def build_message_dict(code: str, **params: str | int | float | bool | None) -> dict[str, Any]:
    return build_message(code, **params).model_dump()


def get_message_code(value: str | Mapping[str, Any] | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    code = value.get("code")
    if isinstance(code, str):
        return code
    return None


def raise_app_error(status_code: int, code: str, **params: str | int | float | bool | None) -> None:
    raise HTTPException(status_code=status_code, detail=build_message_dict(code, **params))
