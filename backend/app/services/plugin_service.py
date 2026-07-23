from __future__ import annotations

import json
import os
import shutil
import stat
import tempfile
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

from fastapi import UploadFile, status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.messages import raise_app_error
from backend.app.models.plugin import InstalledPlugin
from backend.app.plugins.loader import PluginLoadError, validate_entrypoint_source
from backend.app.plugins.manager import PluginLifecycleError, plugin_manager
from backend.app.plugins.manifest import PluginManifest
from backend.app.schemas.plugin import (
    InstalledPluginRead,
    RuntimeCapabilitiesRead,
    RuntimeCapabilityProviderRead,
    RuntimeCapabilityRead,
)


MAX_ARCHIVE_ENTRIES = 2000
MAX_MANIFEST_BYTES = 1024 * 1024


def list_plugins(db: Session) -> list[InstalledPluginRead]:
    records = db.scalars(select(InstalledPlugin).order_by(InstalledPlugin.name, InstalledPlugin.plugin_id)).all()
    return [serialize_plugin(record) for record in records]


def list_runtime_capabilities(db: Session) -> RuntimeCapabilitiesRead:
    runtime_capabilities = plugin_manager.get_runtime_capabilities()
    plugin_ids = {provider.plugin_id for providers in runtime_capabilities.values() for provider in providers}
    names = (
        {
            record.plugin_id: record.name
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
                        name=names.get(provider.plugin_id, provider.plugin_id),
                        version=provider.plugin_version,
                    )
                    for provider in providers
                ],
            )
            for capability, providers in runtime_capabilities.items()
        ]
    )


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
        destination = settings.plugins_path / manifest.id
        existing = db.scalar(select(InstalledPlugin).where(InstalledPlugin.plugin_id == manifest.id))
        if existing is not None or destination.exists():
            raise_app_error(status.HTTP_409_CONFLICT, "error.plugin.already_installed", plugin_id=manifest.id)

        validate_entrypoint_source(extracted_path, manifest.entrypoint)
        os.replace(extracted_path, destination)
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
        return serialize_plugin(record)
    except (json.JSONDecodeError, UnicodeDecodeError, ValidationError) as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.invalid_manifest", reason=str(exc))
    except (zipfile.BadZipFile, PluginLoadError) as exc:
        raise_app_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "error.plugin.invalid_archive", reason=str(exc))
    finally:
        shutil.rmtree(staging_root, ignore_errors=True)
        await upload.close()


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


def serialize_plugin(record: InstalledPlugin) -> InstalledPluginRead:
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
    )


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
