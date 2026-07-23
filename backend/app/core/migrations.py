from __future__ import annotations

import logging
import os
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from alembic.script.revision import ResolutionError, RevisionError
from alembic.util.exc import CommandError
from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.pool import NullPool

from backend.app.core.config import get_settings


logger = logging.getLogger(__name__)

MIGRATIONS_PATH = Path(__file__).resolve().parents[2] / "migrations"
VERSION_TABLE = "alembic_version"


class DatabaseMigrationError(RuntimeError):
    """Raised when a database cannot be upgraded without risking its data."""


@dataclass(frozen=True)
class MigrationResult:
    previous_revision: str | None
    current_revision: str
    backup_path: Path | None = None
    adopted_existing_schema: bool = False


def build_alembic_config(database_url: str) -> Config:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS_PATH))
    config.attributes["database_url"] = database_url
    return config


def get_database_revision(database_url: str | None = None) -> str | None:
    resolved_url = database_url or get_settings().database_url
    engine = _create_migration_engine(resolved_url)
    try:
        with engine.connect() as connection:
            revisions = MigrationContext.configure(connection).get_current_heads()
    finally:
        engine.dispose()

    if not revisions:
        return None
    if len(revisions) != 1:
        raise DatabaseMigrationError(f"Database has multiple active revisions: {', '.join(revisions)}")
    return revisions[0]


def upgrade_database(database_url: str | None = None) -> MigrationResult:
    resolved_url = database_url or get_settings().database_url
    config = build_alembic_config(resolved_url)
    try:
        scripts = ScriptDirectory.from_config(config)
        target_revision = scripts.get_current_head()
    except CommandError as exc:
        raise DatabaseMigrationError("The application migration graph must have exactly one head.") from exc
    if target_revision is None:
        raise DatabaseMigrationError("No database migration head is configured.")

    lock = _database_lock(resolved_url)
    with lock:
        engine = _create_migration_engine(resolved_url)
        try:
            with engine.connect() as connection:
                table_names = set(inspect(connection).get_table_names())
                revisions = MigrationContext.configure(connection).get_current_heads()
                previous_revision = _single_revision(revisions)
                application_tables = table_names - {VERSION_TABLE}

                if previous_revision is None and application_tables:
                    matched_revision = _find_matching_unversioned_revision(connection, scripts)
                    adopt_existing_schema = True
                else:
                    matched_revision = previous_revision
                    adopt_existing_schema = False

                if previous_revision == target_revision:
                    return MigrationResult(previous_revision, target_revision)

                _validate_revision_path(scripts, matched_revision, target_revision)
        finally:
            engine.dispose()

        backup_path = (
            _backup_sqlite_database(resolved_url, previous_revision, target_revision)
            if application_tables
            else None
        )

        if adopt_existing_schema:
            try:
                command.stamp(config, matched_revision)
            except Exception as exc:
                raise DatabaseMigrationError(
                    f"Failed to adopt existing database schema at revision {matched_revision}. "
                    f"Backup: {backup_path}."
                ) from exc
            _assert_database_revision(resolved_url, matched_revision)
            logger.info("Adopted existing database schema at revision %s", matched_revision)
            if matched_revision == target_revision:
                return MigrationResult(
                    previous_revision=None,
                    current_revision=target_revision,
                    backup_path=backup_path,
                    adopted_existing_schema=True,
                )

        try:
            command.upgrade(config, "head")
        except Exception as exc:
            raise DatabaseMigrationError(
                f"Failed to upgrade database from {matched_revision or 'empty'} to {target_revision}. "
                f"Backup: {backup_path}."
            ) from exc

        _assert_database_revision(resolved_url, target_revision)
        logger.info("Database upgraded from %s to %s", matched_revision or "empty", target_revision)
        return MigrationResult(
            matched_revision,
            target_revision,
            backup_path=backup_path,
            adopted_existing_schema=adopt_existing_schema,
        )


def _create_migration_engine(database_url: str):
    kwargs: dict[str, Any] = {"future": True, "poolclass": NullPool}
    if database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        database_path = _sqlite_database_path(database_url)
        if database_path is not None:
            database_path.parent.mkdir(parents=True, exist_ok=True)
    return create_engine(database_url, **kwargs)


def _single_revision(revisions: tuple[str, ...]) -> str | None:
    if not revisions:
        return None
    if len(revisions) != 1:
        raise DatabaseMigrationError(f"Database has multiple active revisions: {', '.join(revisions)}")
    return revisions[0]


def _validate_revision_path(
    scripts: ScriptDirectory,
    current_revision: str | None,
    target_revision: str,
) -> None:
    if current_revision is None:
        return
    try:
        scripts.get_revision(current_revision)
        list(scripts.iterate_revisions(target_revision, current_revision))
    except (CommandError, ResolutionError, RevisionError) as exc:
        raise DatabaseMigrationError(
            f"Database revision {current_revision!r} is unknown or newer than application revision "
            f"{target_revision!r}."
        ) from exc


def _find_matching_unversioned_revision(
    connection: Connection,
    scripts: ScriptDirectory,
) -> str:
    if connection.dialect.name != "sqlite":
        raise DatabaseMigrationError(
            "Automatic adoption of an unversioned database is currently supported only for SQLite."
        )

    actual_snapshot = _schema_snapshot(connection)
    expected_head_snapshot: dict[str, dict[str, object]] | None = None
    for revision in scripts.walk_revisions(base="base", head="heads"):
        expected_snapshot = _schema_snapshot_for_revision(revision.revision)
        if expected_head_snapshot is None:
            expected_head_snapshot = expected_snapshot
        if actual_snapshot == expected_snapshot:
            return revision.revision

    difference = _schema_difference_summary(actual_snapshot, expected_head_snapshot or {})
    raise DatabaseMigrationError(
        "The database has no version marker and does not match any known migration revision. "
        f"Refusing automatic adoption. Differences from current schema: {difference}"
    )


def _schema_snapshot_for_revision(revision: str) -> dict[str, dict[str, object]]:
    with tempfile.TemporaryDirectory(prefix="billweave-schema-") as temp_dir:
        database_path = Path(temp_dir) / "schema.db"
        database_url = f"sqlite:///{database_path.resolve().as_posix()}"
        command.upgrade(build_alembic_config(database_url), revision)
        engine = _create_migration_engine(database_url)
        try:
            with engine.connect() as connection:
                return _schema_snapshot(connection)
        finally:
            engine.dispose()


def _schema_snapshot(connection: Connection) -> dict[str, dict[str, object]]:
    inspector = inspect(connection)
    snapshot: dict[str, dict[str, object]] = {}
    for table_name in sorted(set(inspector.get_table_names()) - {VERSION_TABLE}):
        columns = tuple(
            sorted(
                (
                    column["name"],
                    str(column["type"]).upper(),
                    bool(column["nullable"]),
                    _normalize_default(column.get("default")),
                )
                for column in inspector.get_columns(table_name)
            )
        )
        foreign_keys = tuple(
            sorted(
                (
                    tuple(item["constrained_columns"]),
                    item["referred_table"],
                    tuple(item["referred_columns"]),
                    str(item.get("options", {}).get("ondelete") or "").upper(),
                )
                for item in inspector.get_foreign_keys(table_name)
            )
        )
        indexes = tuple(
            sorted(
                (
                    item["name"],
                    tuple(item["column_names"]),
                    bool(item["unique"]),
                )
                for item in inspector.get_indexes(table_name)
            )
        )
        unique_constraints = tuple(
            sorted(
                tuple(item["column_names"])
                for item in inspector.get_unique_constraints(table_name)
            )
        )
        check_constraints = tuple(
            sorted(str(item.get("sqltext") or "") for item in inspector.get_check_constraints(table_name))
        )
        snapshot[table_name] = {
            "columns": columns,
            "primary_key": tuple(inspector.get_pk_constraint(table_name).get("constrained_columns") or ()),
            "foreign_keys": foreign_keys,
            "indexes": indexes,
            "unique_constraints": unique_constraints,
            "check_constraints": check_constraints,
        }
    return snapshot


def _normalize_default(value: object) -> str:
    if value is None:
        return ""
    return " ".join(str(value).strip().split()).upper()


def _schema_difference_summary(
    actual: dict[str, dict[str, object]],
    expected: dict[str, dict[str, object]],
) -> str:
    actual_tables = set(actual)
    expected_tables = set(expected)
    parts: list[str] = []
    missing_tables = sorted(expected_tables - actual_tables)
    extra_tables = sorted(actual_tables - expected_tables)
    changed_tables = sorted(
        table_name
        for table_name in actual_tables & expected_tables
        if actual[table_name] != expected[table_name]
    )
    if missing_tables:
        parts.append(f"missing tables={missing_tables}")
    if extra_tables:
        parts.append(f"extra tables={extra_tables}")
    if changed_tables:
        parts.append(f"changed tables={changed_tables}")
    return "; ".join(parts) or "unknown schema difference"


def _sqlite_database_path(database_url: str) -> Path | None:
    url = make_url(database_url)
    if not url.drivername.startswith("sqlite") or not url.database:
        return None
    if url.database == ":memory:" or url.database.startswith("file::memory:"):
        return None
    path = Path(url.database)
    return path if path.is_absolute() else (Path.cwd() / path).resolve()


def _backup_sqlite_database(
    database_url: str,
    current_revision: str | None,
    target_revision: str,
) -> Path | None:
    source_path = _sqlite_database_path(database_url)
    if source_path is None or not source_path.exists() or source_path.stat().st_size == 0:
        return None

    backup_dir = source_path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    from_revision = _safe_filename_part(current_revision or "unversioned")
    to_revision = _safe_filename_part(target_revision)
    backup_path = backup_dir / (
        f"{source_path.stem}_before_{from_revision}_to_{to_revision}_{timestamp}{source_path.suffix or '.db'}"
    )

    try:
        with sqlite3.connect(source_path) as source, sqlite3.connect(backup_path) as destination:
            source.backup(destination)
    except Exception as exc:
        backup_path.unlink(missing_ok=True)
        raise DatabaseMigrationError(f"Failed to back up database to {backup_path}.") from exc

    logger.info("Database backup created at %s", backup_path)
    return backup_path


def _safe_filename_part(value: str) -> str:
    return "".join(character if character.isalnum() or character in {"-", "_"} else "_" for character in value)


def _assert_database_revision(database_url: str, expected_revision: str) -> None:
    current_revision = get_database_revision(database_url)
    if current_revision != expected_revision:
        raise DatabaseMigrationError(
            f"Database upgrade finished at {current_revision!r}, expected {expected_revision!r}."
        )


@contextmanager
def _sqlite_file_lock(database_url: str) -> Iterator[None]:
    database_path = _sqlite_database_path(database_url)
    if database_path is None:
        yield
        return

    lock_path = database_path.with_name(f"{database_path.name}.migration.lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a+b") as lock_file:
        if os.name == "nt":
            import msvcrt

            if lock_file.tell() == 0:
                lock_file.write(b"\0")
                lock_file.flush()
            lock_file.seek(0)
            msvcrt.locking(lock_file.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _database_lock(database_url: str):
    return _sqlite_file_lock(database_url) if _sqlite_database_path(database_url) is not None else nullcontext()


if __name__ == "__main__":
    result = upgrade_database()
    print(f"Database revision: {result.current_revision}")
    if result.backup_path is not None:
        print(f"Backup: {result.backup_path}")
