from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Callable, Sequence

from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.engine.reflection import Inspector

RUNTIME_PATCH_TABLE = "runtime_schema_patches"
SchemaPredicate = Callable[[Inspector], bool]
PatchExecutor = Callable[[Connection], None]


@dataclass(frozen=True)
class RuntimeSchemaPatch:
    patch_id: str
    description: str
    should_apply: SchemaPredicate
    apply: PatchExecutor


@dataclass(frozen=True)
class RuntimeColumnSpec:
    name: str
    sql_definition: str


def _has_table(inspector: Inspector, table_name: str) -> bool:
    return inspector.has_table(table_name)


def _has_column(inspector: Inspector, table_name: str, column_name: str) -> bool:
    if not _has_table(inspector, table_name):
        return False
    return column_name in {column["name"] for column in inspector.get_columns(table_name)}


def _ensure_patch_table(connection: Connection) -> None:
    connection.execute(
        text(
            f"""
            CREATE TABLE IF NOT EXISTS {RUNTIME_PATCH_TABLE} (
                patch_id TEXT PRIMARY KEY,
                description TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )
            """
        )
    )


def _load_applied_patch_ids(connection: Connection) -> set[str]:
    rows = connection.execute(text(f"SELECT patch_id FROM {RUNTIME_PATCH_TABLE}"))
    return {str(row[0]) for row in rows}


def _record_patch(connection: Connection, patch: RuntimeSchemaPatch) -> None:
    connection.execute(
        text(
            f"""
            INSERT INTO {RUNTIME_PATCH_TABLE} (patch_id, description, applied_at)
            VALUES (:patch_id, :description, :applied_at)
            """
        ),
        {
            "patch_id": patch.patch_id,
            "description": patch.description,
            "applied_at": datetime.now(UTC).isoformat(),
        },
    )


def missing_columns_predicate(table_name: str, *column_names: str) -> SchemaPredicate:
    def predicate(inspector: Inspector) -> bool:
        return _has_table(inspector, table_name) and any(
            not _has_column(inspector, table_name, column_name) for column_name in column_names
        )

    return predicate


def sql_statements_patch(
    *,
    patch_id: str,
    description: str,
    should_apply: SchemaPredicate,
    statements: Sequence[str],
) -> RuntimeSchemaPatch:
    compiled_statements = tuple(statements)

    def apply(connection: Connection) -> None:
        for statement in compiled_statements:
            connection.execute(text(statement))

    return RuntimeSchemaPatch(
        patch_id=patch_id,
        description=description,
        should_apply=should_apply,
        apply=apply,
    )


def add_columns_patch(
    *,
    patch_id: str,
    description: str,
    table_name: str,
    columns: Sequence[RuntimeColumnSpec],
) -> RuntimeSchemaPatch:
    compiled_columns = tuple(columns)

    def should_apply(inspector: Inspector) -> bool:
        return missing_columns_predicate(
            table_name,
            *(column.name for column in compiled_columns),
        )(inspector)

    def apply(connection: Connection) -> None:
        for column in compiled_columns:
            inspector = inspect(connection)
            if _has_column(inspector, table_name, column.name):
                continue
            connection.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN {column.name} {column.sql_definition}")
            )

    return RuntimeSchemaPatch(
        patch_id=patch_id,
        description=description,
        should_apply=should_apply,
        apply=apply,
    )


RUNTIME_SCHEMA_PATCHES: tuple[RuntimeSchemaPatch, ...] = (
    add_columns_patch(
        patch_id="2026_04_05_ledger_draft_cleanup_settings",
        description="Add ledger draft cleanup settings for databases created before 2026-04-05.",
        table_name="ledgers",
        columns=(
            RuntimeColumnSpec(
                name="draft_auto_cleanup_enabled",
                sql_definition="BOOLEAN NOT NULL DEFAULT 1",
            ),
            RuntimeColumnSpec(
                name="draft_expiry_hours",
                sql_definition="INTEGER NOT NULL DEFAULT 24",
            ),
        ),
    ),
)


def apply_runtime_schema_patches(engine: Engine) -> None:
    """
    Apply idempotent compatibility patches for databases created by older images.

    Alembic remains the source of truth for formal schema evolution. This runtime
    patch layer exists to keep long-lived SQLite volumes created by older Docker
    images bootable even when they predate proper migration history.
    """

    with engine.begin() as connection:
        _ensure_patch_table(connection)
        applied_patch_ids = _load_applied_patch_ids(connection)

        for patch in RUNTIME_SCHEMA_PATCHES:
            if patch.patch_id in applied_patch_ids:
                continue

            inspector = inspect(connection)
            if patch.should_apply(inspector):
                patch.apply(connection)

            _record_patch(connection, patch)


def ensure_legacy_schema_compatibility(engine: Engine) -> None:
    apply_runtime_schema_patches(engine)
