import sqlite3

from sqlalchemy import create_engine, inspect, text

from backend.app.core.runtime_schema import (
    RUNTIME_PATCH_TABLE,
    RuntimeColumnSpec,
    add_columns_patch,
    apply_runtime_schema_patches,
)


def test_runtime_schema_patches_upgrade_legacy_ledgers_table(tmp_path) -> None:
    database_path = tmp_path / "legacy.db"

    with sqlite3.connect(database_path) as connection:
        connection.execute("CREATE TABLE ledgers (id INTEGER PRIMARY KEY)")
        connection.commit()

    engine = create_engine(f"sqlite:///{database_path}", future=True)

    apply_runtime_schema_patches(engine)
    apply_runtime_schema_patches(engine)

    inspector = inspect(engine)
    ledger_columns = {column["name"] for column in inspector.get_columns("ledgers")}

    assert "draft_auto_cleanup_enabled" in ledger_columns
    assert "draft_expiry_hours" in ledger_columns

    with engine.connect() as connection:
        recorded_patches = connection.execute(text(f"SELECT patch_id FROM {RUNTIME_PATCH_TABLE}")).scalars().all()

    assert recorded_patches == ["2026_04_05_ledger_draft_cleanup_settings"]


def test_add_columns_patch_helper_adds_only_missing_columns(tmp_path) -> None:
    database_path = tmp_path / "helper.db"

    with sqlite3.connect(database_path) as connection:
        connection.execute("CREATE TABLE sample (id INTEGER PRIMARY KEY, existing TEXT)")
        connection.commit()

    engine = create_engine(f"sqlite:///{database_path}", future=True)
    patch = add_columns_patch(
        patch_id="helper_test_patch",
        description="Add a missing column to sample.",
        table_name="sample",
        columns=(
            RuntimeColumnSpec(name="existing", sql_definition="TEXT"),
            RuntimeColumnSpec(name="added_later", sql_definition="INTEGER NOT NULL DEFAULT 0"),
        ),
    )

    with engine.begin() as connection:
        patch.apply(connection)
        patch.apply(connection)

    inspector = inspect(engine)
    columns = {column["name"] for column in inspector.get_columns("sample")}

    assert columns == {"id", "existing", "added_later"}
