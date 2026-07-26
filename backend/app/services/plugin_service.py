from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Literal

from fastapi import UploadFile, status
from packaging.version import Version
from pydantic import ValidationError
from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError, ValidationError as JSONSchemaValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.messages import raise_app_error
from backend.app.models.plugin import InstalledPlugin
from backend.app.plugins.contracts import PluginWebUIError
from backend.app.plugins.loader import PluginLoadError, validate_entrypoint_source
from backend.app.plugins.manager import PluginLifecycleError, plugin_manager
from backend.app.plugins.manifest import PluginManifest
from backend.app.plugins.configuration import (
    clear_ephemeral_configuration,
    get_ephemeral_configuration,
    set_ephemeral_configuration,
)
from backend.app.schemas.plugin import (
    InstalledPluginRead,
    PluginConfigurationRead,
    RuntimeCapabilitiesRead,
    RuntimeCapabilityProviderRead,
    RuntimeCapabilityRead,
)


MAX_ARCHIVE_ENTRIES = 2000
MAX_MANIFEST_BYTES = 1024 * 1024


def list_plugins(db: Session) -> list[InstalledPluginRead]:
    records = db.scalars(select(InstalledPlugin).order_by(InstalledPlugin.name, InstalledPlugin.plugin_id)).all()
    return [serialize_plugin(record) for record in records]


def list_runtime_capabilities(db: Session, *, requesting_user_id: int) -> RuntimeCapabilitiesRead:
    runtime_capabilities = plugin_manager.get_runtime_capabilities()
    plugin_ids = {provider.plugin_id for providers in runtime_capabilities.values() for provider in providers}
    plugin_records = (
        {
            record.plugin_id: record
            for record in db.scalars(select(InstalledPlugin).where(InstalledPlugin.plugin_id.in_(plugin_ids))).all()
        }
        if plugin_ids
        else {}
    )
    return RuntimeCapabilitiesRead(
        capabilities=[
            RuntimeCapabilityRead(
                capability=capability,
                providers=[
                    RuntimeCapabilityProviderRead(
                        plugin_id=provider.plugin_id,
                        name=(plugin_records.get(provider.plugin_id).name if plugin_records.get(provider.plugin_id) else provider.plugin_id),
                        version=provider.plugin_version,
                        uses_models=bool(
                            plugin_records.get(provider.plugin_id)
                            and plugin_records[provider.plugin_id].manifest_json.get("uses_models")
                        ),
                        has_user_config=bool(
                            plugin_records.get(provider.plugin_id)
                            and plugin_records[provider.plugin_id].manifest_json.get("user_config_schema")
                        ),
                        diagnostics_enabled=bool(
                            _get_runtime_metadata(provider.instance, requesting_user_id).get("diagnostics_enabled")
                        ),
                    )
                    for provider in providers
                ],
            )
            for capability, providers in runtime_capabilities.items()
        ]
    )


def _get_runtime_metadata(instance: object, requesting_user_id: int) -> dict:
    method = getattr(instance, "get_runtime_metadata", None)
    if not callable(method):
        return {}
    try:
        metadata = method(requesting_user_id)
    except Exception:
        return {}
    return metadata if isinstance(metadata, dict) else {}


async def install_plugin(db: Session, upload: UploadFile) -> InstalledPluginRead:
    settings = get_settings()
    if not upload.filename or not upload.filename.lower().endswith(".zip"):
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.zip_required")

    settings.plugins_path.mkdir(parents=True, exist_ok=True)
    staging_root = Path(tempfile.mkdtemp(prefix=".plugin-install-", dir=settings.plugins_path))
    archive_path = staging_root / "upload.zip"
    extracted_path = staging_root / "package"
    destination: Path | None = None
    try:
        await _store_upload(upload, archive_path, settings.plugin_max_archive_mb * 1024 * 1024)
        manifest = _extract_and_validate_archive(
            archive_path,
            extracted_path,
            settings.plugin_max_unpacked_mb * 1024 * 1024,
        )
        validate_entrypoint_source(extracted_path, manifest.entrypoint)
        _validate_manifest_resources(extracted_path, manifest)
        destination = settings.plugins_path / manifest.id
        existing = db.scalar(select(InstalledPlugin).where(InstalledPlugin.plugin_id == manifest.id))
        if existing is not None:
            return _upgrade_plugin(db, existing, manifest, extracted_path, destination)
        if destination.exists():
            raise_app_error(status.HTTP_409_CONFLICT, "error.plugin.already_installed", plugin_id=manifest.id)

        os.replace(extracted_path, destination)
        try:
            _prepare_plugin_environment(manifest, destination)
        except Exception:
            shutil.rmtree(destination, ignore_errors=True)
            raise
        now = datetime.now(UTC)
        record = InstalledPlugin(
            plugin_id=manifest.id,
            name=manifest.name,
            version=manifest.version,
            description=manifest.description,
            author=manifest.author,
            homepage=manifest.homepage,
            entrypoint=manifest.entrypoint,
            billweave_version=manifest.billweave_version,
            capabilities=manifest.capabilities,
            manifest_json=manifest.as_json(),
            is_enabled=False,
            last_error=None,
            installed_at=now,
            updated_at=now,
        )
        db.add(record)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            shutil.rmtree(destination, ignore_errors=True)
            raise_app_error(status.HTTP_409_CONFLICT, "error.plugin.already_installed", plugin_id=manifest.id)
        except Exception:
            db.rollback()
            shutil.rmtree(destination, ignore_errors=True)
            raise
        db.refresh(record)
        (settings.plugin_data_path / manifest.id).mkdir(parents=True, exist_ok=True)
        (settings.plugin_config_path / manifest.id).mkdir(parents=True, exist_ok=True)
        return serialize_plugin(record, install_action="installed")
    except (json.JSONDecodeError, UnicodeDecodeError, ValidationError) as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.invalid_manifest", reason=str(exc))
    except (zipfile.BadZipFile, PluginLoadError) as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.invalid_archive", reason=str(exc))
    finally:
        shutil.rmtree(staging_root, ignore_errors=True)
        await upload.close()


def _upgrade_plugin(
    db: Session,
    record: InstalledPlugin,
    manifest: PluginManifest,
    extracted_path: Path,
    destination: Path,
) -> InstalledPluginRead:
    if Version(manifest.version) <= Version(record.version):
        raise_app_error(
            status.HTTP_409_CONFLICT,
            "error.plugin.version_not_newer",
            current_version=record.version,
            new_version=manifest.version,
        )
    if not destination.is_dir():
        raise_app_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "error.plugin.upgrade_failed",
            reason="installed plugin files are missing",
        )

    settings = get_settings()
    data_dir = settings.plugin_data_path / manifest.id
    data_dir.mkdir(parents=True, exist_ok=True)
    try:
        environment_candidate, replace_environment = _prepare_upgrade_environment(manifest, extracted_path)
    except Exception as exc:
        raise_app_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "error.plugin.upgrade_failed",
            reason=_format_upgrade_error(exc),
        )

    source_backup = settings.plugins_path / f".plugin-upgrade-{manifest.id}-{uuid.uuid4().hex}"
    environment_root = data_dir / "runtime_env"
    environment_backup = data_dir / f".runtime-env-upgrade-{uuid.uuid4().hex}"
    was_enabled = record.is_enabled
    source_swapped = False
    environment_swapped = False
    try:
        plugin_manager.unload_for_uninstall(record.plugin_id)
        os.replace(destination, source_backup)
        source_swapped = True
        os.replace(extracted_path, destination)

        if replace_environment:
            if environment_root.exists():
                os.replace(environment_root, environment_backup)
                environment_swapped = True
            if environment_candidate is not None:
                os.replace(environment_candidate, environment_root)
                environment_swapped = True

        _apply_manifest_to_record(record, manifest)
        if was_enabled:
            plugin_manager.load_after_upgrade(record)
        db.commit()
    except Exception as exc:
        db.rollback()
        plugin_manager.unload_for_uninstall(record.plugin_id)
        rollback_errors = _restore_plugin_upgrade(
            destination=destination,
            source_backup=source_backup,
            source_swapped=source_swapped,
            environment_root=environment_root,
            environment_backup=environment_backup,
            environment_swapped=environment_swapped,
        )
        if environment_candidate is not None:
            shutil.rmtree(environment_candidate, ignore_errors=True)
        try:
            db.refresh(record)
            if was_enabled:
                plugin_manager.load_after_upgrade(record)
        except Exception as rollback_exc:
            rollback_errors.append(f"reload previous version: {_format_upgrade_error(rollback_exc)}")
        if rollback_errors:
            raise_app_error(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "error.plugin.upgrade_rollback_failed",
                reason="; ".join(rollback_errors),
            )
        raise_app_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "error.plugin.upgrade_failed",
            reason=_format_upgrade_error(exc),
        )

    shutil.rmtree(source_backup, ignore_errors=True)
    shutil.rmtree(environment_backup, ignore_errors=True)
    if environment_candidate is not None:
        shutil.rmtree(environment_candidate, ignore_errors=True)
    db.refresh(record)
    return serialize_plugin(record, install_action="upgraded")


def _apply_manifest_to_record(record: InstalledPlugin, manifest: PluginManifest) -> None:
    record.name = manifest.name
    record.version = manifest.version
    record.description = manifest.description
    record.author = manifest.author
    record.homepage = manifest.homepage
    record.entrypoint = manifest.entrypoint
    record.billweave_version = manifest.billweave_version
    record.capabilities = manifest.capabilities
    record.manifest_json = manifest.as_json()
    record.last_error = None
    record.updated_at = datetime.now(UTC)


def _restore_plugin_upgrade(
    *,
    destination: Path,
    source_backup: Path,
    source_swapped: bool,
    environment_root: Path,
    environment_backup: Path,
    environment_swapped: bool,
) -> list[str]:
    errors: list[str] = []
    if source_swapped:
        try:
            shutil.rmtree(destination, ignore_errors=True)
            os.replace(source_backup, destination)
        except Exception as exc:
            errors.append(f"restore plugin files: {_format_upgrade_error(exc)}")
    if environment_swapped:
        try:
            shutil.rmtree(environment_root, ignore_errors=True)
            if environment_backup.exists():
                os.replace(environment_backup, environment_root)
        except Exception as exc:
            errors.append(f"restore plugin environment: {_format_upgrade_error(exc)}")
    return errors


def _format_upgrade_error(error: Exception) -> str:
    return f"{type(error).__name__}: {error}"


def _validate_manifest_resources(plugin_root: Path, manifest: PluginManifest) -> None:
    expected_suffixes = {
        "requirements": ".txt",
        "config_schema": ".json",
        "user_config_schema": ".json",
        "webui": ".html",
    }
    for field_name, suffix in expected_suffixes.items():
        relative_path = getattr(manifest, field_name)
        if relative_path is None:
            continue
        path = plugin_root / relative_path
        if not path.is_file() or path.suffix.lower() != suffix:
            raise PluginLoadError(f"Manifest resource {field_name!r} is missing or has the wrong file type.")
        if path.stat().st_size > MAX_MANIFEST_BYTES * (4 if field_name == "webui" else 1):
            raise PluginLoadError(f"Manifest resource {field_name!r} is too large.")
        if field_name.endswith("schema"):
            payload = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(payload, dict) or payload.get("type", "object") != "object":
                raise PluginLoadError(f"Manifest resource {field_name!r} must contain an object JSON Schema.")


def _prepare_plugin_environment(manifest: PluginManifest, plugin_root: Path) -> None:
    settings = get_settings()
    environment_root = settings.plugin_data_path / manifest.id / "runtime_env"
    if manifest.requirements is None:
        shutil.rmtree(environment_root, ignore_errors=True)
        return
    marker_path = environment_root / ".billweave-requirements"
    requirements_path = plugin_root / manifest.requirements
    requirements_fingerprint = hashlib.sha256(requirements_path.read_bytes()).hexdigest()
    if marker_path.exists() and marker_path.read_text(encoding="utf-8").strip() == requirements_fingerprint:
        return
    environment_root.parent.mkdir(parents=True, exist_ok=True)
    _install_plugin_environment(environment_root, requirements_path, requirements_fingerprint)


def _prepare_upgrade_environment(manifest: PluginManifest, plugin_root: Path) -> tuple[Path | None, bool]:
    environment_root = get_settings().plugin_data_path / manifest.id / "runtime_env"
    if manifest.requirements is None:
        return None, environment_root.exists()

    requirements_path = plugin_root / manifest.requirements
    requirements_fingerprint = hashlib.sha256(requirements_path.read_bytes()).hexdigest()
    marker_path = environment_root / ".billweave-requirements"
    if marker_path.exists() and marker_path.read_text(encoding="utf-8").strip() == requirements_fingerprint:
        return None, False

    environment_root.parent.mkdir(parents=True, exist_ok=True)
    candidate = environment_root.parent / f".runtime-env-next-{uuid.uuid4().hex}"
    try:
        _install_plugin_environment(candidate, requirements_path, requirements_fingerprint)
    except Exception:
        shutil.rmtree(candidate, ignore_errors=True)
        raise
    return candidate, True


def _install_plugin_environment(environment_root: Path, requirements_path: Path, fingerprint: str) -> None:
    if not environment_root.exists():
        try:
            subprocess.run(
                [sys.executable, "-m", "venv", "--system-site-packages", str(environment_root)],
                check=True,
                capture_output=True,
                text=True,
            )
        except subprocess.CalledProcessError as exc:
            raise PluginLoadError(f"Failed to create plugin environment: {exc.stderr[-2000:]}") from exc
    python_path = environment_root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    result = subprocess.run(
        [str(python_path), "-m", "pip", "install", "--disable-pip-version-check", "-r", str(requirements_path)],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise PluginLoadError(f"Failed to install plugin dependencies: {result.stderr[-2000:]}")
    (environment_root / ".billweave-requirements").write_text(fingerprint + "\n", encoding="utf-8")


def enable_plugin(db: Session, plugin_id: str) -> InstalledPluginRead:
    record = _get_plugin(db, plugin_id)
    try:
        plugin_manager.enable(db, record)
    except PluginLifecycleError as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.enable_failed", reason=str(exc))
    db.refresh(record)
    return serialize_plugin(record)


def disable_plugin(db: Session, plugin_id: str) -> InstalledPluginRead:
    record = _get_plugin(db, plugin_id)
    plugin_manager.disable(db, record)
    db.refresh(record)
    return serialize_plugin(record)


def uninstall_plugin(db: Session, plugin_id: str, purge_data: bool = False) -> None:
    settings = get_settings()
    record = _get_plugin(db, plugin_id)
    plugin_manager.unload_for_uninstall(plugin_id)
    clear_ephemeral_configuration(settings.plugin_config_path / plugin_id)
    source = settings.plugins_path / plugin_id
    trash = settings.plugins_path / f".plugin-uninstall-{plugin_id}-{uuid.uuid4().hex}"
    moved = False
    try:
        if source.exists():
            os.replace(source, trash)
            moved = True
        db.delete(record)
        db.commit()
    except Exception:
        db.rollback()
        if moved and trash.exists() and not source.exists():
            os.replace(trash, source)
        raise
    shutil.rmtree(trash, ignore_errors=True)
    if purge_data:
        shutil.rmtree(settings.plugin_data_path / plugin_id, ignore_errors=True)
        shutil.rmtree(settings.plugin_config_path / plugin_id, ignore_errors=True)


def serialize_plugin(
    record: InstalledPlugin,
    *,
    install_action: Literal["installed", "upgraded"] | None = None,
) -> InstalledPluginRead:
    loaded = plugin_manager.is_loaded(record.plugin_id)
    if record.is_enabled and not loaded:
        runtime_state = "error"
    elif loaded:
        runtime_state = "enabled"
    else:
        runtime_state = "disabled"
    return InstalledPluginRead(
        id=record.id,
        plugin_id=record.plugin_id,
        name=record.name,
        version=record.version,
        description=record.description,
        author=record.author,
        homepage=record.homepage,
        billweave_version=record.billweave_version,
        capabilities=list(record.capabilities or []),
        is_enabled=record.is_enabled,
        is_loaded=loaded,
        runtime_state=runtime_state,
        last_error=record.last_error,
        installed_at=record.installed_at,
        updated_at=record.updated_at,
        has_system_config=bool(record.manifest_json.get("config_schema")),
        has_user_config=bool(record.manifest_json.get("user_config_schema")),
        has_webui=bool(record.manifest_json.get("webui")),
        uses_models=bool(record.manifest_json.get("uses_models")),
        install_action=install_action,
    )


def get_plugin_configuration(
    db: Session,
    plugin_id: str,
    *,
    scope: str,
    user_id: int | None = None,
) -> PluginConfigurationRead:
    record = _get_plugin(db, plugin_id)
    schema_field = "config_schema" if scope == "system" else "user_config_schema"
    schema = _read_manifest_json_resource(record, schema_field)
    path = _configuration_path(plugin_id, scope=scope, user_id=user_id)
    values = {**_read_configuration_values(plugin_id, scope=scope, user_id=user_id), **get_ephemeral_configuration(path)}
    return PluginConfigurationRead(
        plugin_id=plugin_id,
        scope=scope,
        schema=schema,
        values=_apply_schema_defaults(schema, values),
    )


def update_plugin_configuration(
    db: Session,
    plugin_id: str,
    values: dict,
    *,
    scope: str,
    user_id: int | None = None,
) -> PluginConfigurationRead:
    record = _get_plugin(db, plugin_id)
    schema_field = "config_schema" if scope == "system" else "user_config_schema"
    schema = _read_manifest_json_resource(record, schema_field)
    try:
        Draft202012Validator.check_schema(schema)
        Draft202012Validator(schema).validate(values)
    except (SchemaError, JSONSchemaValidationError) as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.config_invalid", reason=exc.message)
    path = _configuration_path(plugin_id, scope=scope, user_id=user_id)
    properties = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    ephemeral_names = {
        name for name, definition in properties.items()
        if isinstance(definition, dict) and definition.get("x-ephemeral") is True
    }
    persistent_values = {name: value for name, value in values.items() if name not in ephemeral_names}
    ephemeral_values = {name: value for name, value in values.items() if name in ephemeral_names}
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = path.with_suffix(f"{path.suffix}.{uuid.uuid4().hex}.tmp")
    temporary_path.write_text(json.dumps(persistent_values, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_path, path)
    set_ephemeral_configuration(path, ephemeral_values)
    return PluginConfigurationRead(plugin_id=plugin_id, scope=scope, schema=schema, values=values)


def get_plugin_webui_path(db: Session, plugin_id: str) -> Path:
    record = _get_plugin(db, plugin_id)
    _ensure_plugin_webui_available(record)
    relative_path = record.manifest_json.get("webui")
    if not isinstance(relative_path, str):
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.webui_not_found")
    path = get_settings().plugins_path / plugin_id / relative_path
    if not path.is_file():
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.webui_not_found")
    return path


def execute_plugin_webui_action(db: Session, plugin_id: str, action: str, payload: dict) -> dict:
    record = _get_plugin(db, plugin_id)
    _ensure_plugin_webui_available(record)
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,63}", action):
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.webui_action_invalid")
    try:
        return plugin_manager.execute_webui_action(plugin_id, action, payload)
    except PluginLifecycleError:
        raise_app_error(status.HTTP_409_CONFLICT, "error.plugin.not_enabled")
    except PluginWebUIError as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.webui_action_failed", reason=str(exc))


def _ensure_plugin_webui_available(record: InstalledPlugin) -> None:
    if not isinstance(record.manifest_json.get("webui"), str):
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.webui_not_found")
    if not record.is_enabled or not plugin_manager.is_loaded(record.plugin_id):
        raise_app_error(status.HTTP_409_CONFLICT, "error.plugin.not_enabled")


def _read_manifest_json_resource(record: InstalledPlugin, field_name: str) -> dict:
    relative_path = record.manifest_json.get(field_name)
    if not isinstance(relative_path, str):
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.config_schema_not_found")
    path = get_settings().plugins_path / record.plugin_id / relative_path
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.config_schema_invalid")
    if not isinstance(payload, dict):
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.config_schema_invalid")
    return payload


def _configuration_path(plugin_id: str, *, scope: str, user_id: int | None) -> Path:
    root = get_settings().plugin_config_path / plugin_id
    if scope == "system":
        return root / "config.json"
    if user_id is None:
        raise ValueError("user_id is required for user plugin configuration")
    return root / "users" / f"{user_id}.json"


def _read_configuration_values(plugin_id: str, *, scope: str, user_id: int | None) -> dict:
    path = _configuration_path(plugin_id, scope=scope, user_id=user_id)
    if not path.is_file():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _apply_schema_defaults(schema: dict, values: dict) -> dict:
    result = dict(values)
    properties = schema.get("properties")
    if not isinstance(properties, dict):
        return result
    for key, definition in properties.items():
        if key not in result and isinstance(definition, dict) and "default" in definition:
            result[key] = definition["default"]
    return result


def _get_plugin(db: Session, plugin_id: str) -> InstalledPlugin:
    record = db.scalar(select(InstalledPlugin).where(InstalledPlugin.plugin_id == plugin_id))
    if record is None:
        raise_app_error(status.HTTP_404_NOT_FOUND, "error.plugin.not_found", plugin_id=plugin_id)
    return record


async def _store_upload(upload: UploadFile, archive_path: Path, max_bytes: int) -> None:
    total = 0
    with archive_path.open("wb") as destination:
        while chunk := await upload.read(1024 * 1024):
            total += len(chunk)
            if total > max_bytes:
                raise_app_error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "error.plugin.archive_too_large")
            destination.write(chunk)
    if total == 0:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.invalid_archive")


def _extract_and_validate_archive(archive_path: Path, target: Path, max_unpacked_bytes: int) -> PluginManifest:
    with zipfile.ZipFile(archive_path) as archive:
        entries = [item for item in archive.infolist() if not _is_ignored_archive_entry(item.filename)]
        if not entries or len(entries) > MAX_ARCHIVE_ENTRIES:
            raise zipfile.BadZipFile("Archive contains an invalid number of entries.")
        if any(item.flag_bits & 0x1 for item in entries):
            raise zipfile.BadZipFile("Encrypted ZIP entries are not supported.")
        if any(_is_symlink(item) for item in entries):
            raise zipfile.BadZipFile("Symbolic links are not allowed in plugin archives.")
        if sum(item.file_size for item in entries) > max_unpacked_bytes:
            raise zipfile.BadZipFile("Unpacked plugin exceeds the configured size limit.")

        normalized = [(item, _safe_archive_path(item.filename)) for item in entries]
        prefix = _archive_root_prefix([path for item, path in normalized if not item.is_dir()])
        target.mkdir(parents=True, exist_ok=False)
        seen_paths: set[PurePosixPath] = set()
        for item, path in normalized:
            relative_path = _strip_archive_prefix(path, prefix)
            if relative_path is None or not relative_path.parts:
                continue
            if relative_path in seen_paths:
                raise zipfile.BadZipFile(f"Duplicate archive path: {relative_path}")
            seen_paths.add(relative_path)
            destination = target.joinpath(*relative_path.parts)
            if item.is_dir():
                destination.mkdir(parents=True, exist_ok=True)
                continue
            destination.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, destination.open("wb") as output:
                shutil.copyfileobj(source, output)

    manifest_path = target / "plugin.json"
    if not manifest_path.is_file() or manifest_path.stat().st_size > MAX_MANIFEST_BYTES:
        raise zipfile.BadZipFile("plugin.json is missing or too large.")
    manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
    return PluginManifest.model_validate(manifest_data)


def _safe_archive_path(value: str) -> PurePosixPath:
    if "\\" in value:
        raise zipfile.BadZipFile(f"Invalid archive path: {value}")
    path = PurePosixPath(value)
    if path.is_absolute() or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
        raise zipfile.BadZipFile(f"Invalid archive path: {value}")
    return path


def _archive_root_prefix(files: list[PurePosixPath]) -> str | None:
    if PurePosixPath("plugin.json") in files:
        return None
    manifest_candidates = [path for path in files if len(path.parts) == 2 and path.name == "plugin.json"]
    if len(manifest_candidates) != 1:
        raise zipfile.BadZipFile("The archive must contain one plugin.json at its root.")
    prefix = manifest_candidates[0].parts[0]
    if any(path.parts[0] != prefix for path in files):
        raise zipfile.BadZipFile("Files outside the plugin package root are not allowed.")
    return prefix


def _strip_archive_prefix(path: PurePosixPath, prefix: str | None) -> PurePosixPath | None:
    if prefix is None:
        return path
    if path.parts[0] != prefix:
        return None
    return PurePosixPath(*path.parts[1:])


def _is_symlink(item: zipfile.ZipInfo) -> bool:
    return stat.S_IFMT(item.external_attr >> 16) == stat.S_IFLNK


def _is_ignored_archive_entry(value: str) -> bool:
    path = PurePosixPath(value)
    return "__MACOSX" in path.parts or path.name in {".DS_Store", "Thumbs.db"}
