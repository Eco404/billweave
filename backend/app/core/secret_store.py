from __future__ import annotations

import base64
import hashlib
import json
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from backend.app.core.config import get_settings


class SecretDecryptionError(RuntimeError):
    pass


def _fernet() -> Fernet:
    settings = get_settings()
    source = settings.encryption_key or settings.secret_key
    key = base64.urlsafe_b64encode(hashlib.sha256(source.encode("utf-8")).digest())
    return Fernet(key)


def encrypt_secret(value: str | None) -> str | None:
    if not value:
        return None
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_secret(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return _fernet().decrypt(value.encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeDecodeError, ValueError) as exc:
        raise SecretDecryptionError("Encrypted value cannot be decrypted with the configured key.") from exc


def encrypt_json(value: dict[str, Any] | None) -> str | None:
    if not value:
        return None
    return encrypt_secret(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def decrypt_json(value: str | None) -> dict[str, Any]:
    payload = decrypt_secret(value)
    if not payload:
        return {}
    decoded = json.loads(payload)
    if not isinstance(decoded, dict):
        raise SecretDecryptionError("Encrypted JSON value is not an object.")
    return decoded
