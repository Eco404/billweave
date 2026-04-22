from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_serializer


def serialize_datetime(value: datetime) -> str:
    normalized = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    return normalized.astimezone(UTC).isoformat().replace("+00:00", "Z")


def normalize_temporal_values(value: Any) -> Any:
    if isinstance(value, datetime):
        return serialize_datetime(value)
    if isinstance(value, list):
        return [normalize_temporal_values(item) for item in value]
    if isinstance(value, tuple):
        return [normalize_temporal_values(item) for item in value]
    if isinstance(value, dict):
        return {key: normalize_temporal_values(item) for key, item in value.items()}
    return value


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    @model_serializer(mode="wrap", when_used="json")
    def _serialize_model(self, handler) -> Any:  # type: ignore[no-untyped-def]
        return normalize_temporal_values(handler(self))


class MessageDescriptor(APIModel):
    code: str
    params: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


class MessageResponse(APIModel):
    message: MessageDescriptor
