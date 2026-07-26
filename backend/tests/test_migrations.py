from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import create_engine, inspect, text

import backend.app.models  # noqa: F401
from backend.app.core.database import Base
from backend.app.core.migrations import (
    DatabaseMigrationError,
    build_alembic_config,
    get_database_revision,
    upgrade_database,
)


def _sqlite_url(path: Path) -> str:
    return f"sqlite:///{path.resolve().as_posix()}"


def test_empty_database_upgrades_to_current_head(tmp_path: Path) -> None:
    database_url = _sqlite_url(tmp_path / "empty.db")

    result = upgrade_database(database_url)

    engine = create_engine(database_url)
    try:
        table_names = set(inspect(engine).get_table_names())
    finally:
        engine.dispose()
    command.check(build_alembic_config(database_url))
    assert set(Base.metadata.tables).issubset(table_names)
    assert "alembic_version" in table_names
    assert result.current_revision == get_database_revision(database_url)
    assert result.previous_revision is None
    assert result.backup_path is None


def test_current_unversioned_schema_is_adopted_with_backup(tmp_path: Path) -> None:
    database_path = tmp_path / "unversioned.db"
    database_url = _sqlite_url(database_path)
    engine = create_engine(database_url)
    try:
        Base.metadata.create_all(engine)
        with engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO users (
                        username, email, password_hash, is_active, locale,
                        permission_group, created_at, updated_at
                    ) VALUES (
                        'migration-user', NULL, 'hash', 1, 'ZH_CN',
                        'USER', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    )
                    """
                )
            )
    finally:
        engine.dispose()

    result = upgrade_database(database_url)

    assert result.adopted_existing_schema is True
    assert result.backup_path is not None
    assert result.backup_path.exists()
    assert get_database_revision(database_url) == result.current_revision
    for preserved_database_url in (database_url, _sqlite_url(result.backup_path)):
        preserved_engine = create_engine(preserved_database_url)
        try:
            with preserved_engine.connect() as connection:
                username = connection.scalar(text("SELECT username FROM users"))
        finally:
            preserved_engine.dispose()
        assert username == "migration-user"


def test_legacy_unversioned_database_is_adopted_and_upgraded(tmp_path: Path) -> None:
    database_path = tmp_path / "legacy.db"
    database_url = _sqlite_url(database_path)
    command.upgrade(build_alembic_config(database_url), "0001_legacy_schema")
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO users (
                        id, username, email, password_hash, is_active, is_superadmin,
                        created_at, updated_at
                    ) VALUES
                        (1, 'root', NULL, 'hash', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
                        (2, 'user', NULL, 'hash', 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """
                )
            )
            connection.execute(
                text(
                    """
                    INSERT INTO ledgers (
                        id, name, currency, settlement_mode, settlement_cycle,
                        settlement_day, draft_auto_cleanup_enabled, draft_expiry_hours,
                        created_by_user_id, created_at, updated_at
                    ) VALUES (
                        1, 'Legacy', 'CNY', 'MANUAL', 'MANUAL', NULL, 1, 24,
                        1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    )
                    """
                )
            )
            connection.execute(
                text(
                    """
                    INSERT INTO ledger_members (
                        id, ledger_id, name, linked_user_id, is_active, created_at, updated_at
                    ) VALUES (1, 1, 'Member', 2, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    """
                )
            )
            connection.execute(
                text(
                    """
                    INSERT INTO expenses (
                        id, ledger_id, payer_member_id, payer_mode, title, merchant_name,
                        note, expense_date, total_amount_cents, currency, source_type,
                        receipt_parse_job_id, allocation_input_json, created_by_user_id,
                        created_at, updated_at
                    ) VALUES (
                        1, 1, 1, 'SINGLE', 'Legacy note', 'Shop', NULL,
                        CURRENT_TIMESTAMP, 1000, 'CNY', 'MANUAL', NULL, NULL, 2,
                        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    )
                    """
                )
            )
            connection.execute(text("DROP TABLE alembic_version"))
    finally:
        engine.dispose()

    result = upgrade_database(database_url)

    assert result.adopted_existing_schema is True
    assert result.previous_revision == "0001_legacy_schema"
    assert result.current_revision == "0009_plugin_execution_consents"
    assert result.backup_path is not None
    assert result.backup_path.exists()

    upgraded_engine = create_engine(database_url)
    try:
        upgraded_inspector = inspect(upgraded_engine)
        upgraded_tables = set(upgraded_inspector.get_table_names())
        with upgraded_engine.connect() as connection:
            users = connection.execute(
                text("SELECT username, locale, permission_group FROM users ORDER BY id")
            ).all()
            expense = connection.execute(
                text("SELECT note, created_by_user_id, updated_by_user_id FROM expenses WHERE id = 1")
            ).one()
    finally:
        upgraded_engine.dispose()

    assert users == [("root", "ZH_CN", "SUPERADMIN"), ("user", "ZH_CN", "USER")]
    assert expense == ("Legacy note", 2, 2)
    assert "title" not in {column["name"] for column in upgraded_inspector.get_columns("expenses")}
    assert "runtime_schema_patches" not in upgraded_tables
    assert "roles" not in upgraded_tables
    assert "user_groups" not in upgraded_tables
    assert "installed_plugins" in upgraded_tables
    assert "provider_plugin_id" in {
        column["name"] for column in upgraded_inspector.get_columns("receipt_parse_jobs")
    }
    receipt_job_columns = {
        column["name"] for column in upgraded_inspector.get_columns("receipt_parse_jobs")
    }
    assert "execution_consent_snapshot_json" in receipt_job_columns
    assert "diagnostic_consent" not in receipt_job_columns

    backup_engine = create_engine(_sqlite_url(result.backup_path))
    try:
        backup_inspector = inspect(backup_engine)
        backup_tables = set(backup_inspector.get_table_names())
        backup_user_columns = {column["name"] for column in backup_inspector.get_columns("users")}
        backup_expense_columns = {column["name"] for column in backup_inspector.get_columns("expenses")}
    finally:
        backup_engine.dispose()
    assert "alembic_version" not in backup_tables
    assert "is_superadmin" in backup_user_columns
    assert "title" in backup_expense_columns


def test_unversioned_schema_mismatch_is_rejected(tmp_path: Path) -> None:
    database_url = _sqlite_url(tmp_path / "unknown.db")
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE unexpected_table (id INTEGER PRIMARY KEY)"))
    finally:
        engine.dispose()

    with pytest.raises(DatabaseMigrationError, match="does not match any known migration revision"):
        upgrade_database(database_url)

    assert get_database_revision(database_url) is None


def test_unknown_database_revision_is_rejected(tmp_path: Path) -> None:
    database_url = _sqlite_url(tmp_path / "future.db")
    upgrade_database(database_url)
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(text("UPDATE alembic_version SET version_num = 'future_revision'"))
    finally:
        engine.dispose()

    with pytest.raises(DatabaseMigrationError, match="unknown or newer"):
        upgrade_database(database_url)


def test_current_database_upgrade_is_idempotent(tmp_path: Path) -> None:
    database_path = tmp_path / "current.db"
    database_url = _sqlite_url(database_path)
    first_result = upgrade_database(database_url)

    second_result = upgrade_database(database_url)

    assert second_result.previous_revision == first_result.current_revision
    assert second_result.current_revision == first_result.current_revision
    assert second_result.backup_path is None
    assert not (database_path.parent / "backups").exists()
