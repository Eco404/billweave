import os
import shutil
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

TEST_ROOT = PROJECT_ROOT / ".test-runtime"
TEST_ROOT.mkdir(parents=True, exist_ok=True)

os.environ["APP_ENV"] = "test"
os.environ["BILLWEAVE_SECRET_KEY"] = "test-secret"
os.environ["BILLWEAVE_DATABASE_URL"] = f"sqlite:///{(TEST_ROOT / 'test.db').as_posix()}"
os.environ["BILLWEAVE_STORAGE_DIR"] = (TEST_ROOT / "storage").as_posix()
os.environ["BILLWEAVE_PLUGINS_DIR"] = (TEST_ROOT / "plugins").as_posix()
os.environ["BILLWEAVE_PLUGIN_DATA_DIR"] = (TEST_ROOT / "plugin_data").as_posix()
os.environ["BILLWEAVE_PLUGIN_CONFIG_DIR"] = (TEST_ROOT / "config").as_posix()
os.environ["BILLWEAVE_SCHEDULER_ENABLED"] = "false"
os.environ["BILLWEAVE_CORS_ORIGINS"] = "http://testserver"

from backend.app.core.database import SessionLocal, engine  # noqa: E402
from backend.app.core.migrations import upgrade_database  # noqa: E402
from backend.app.main import create_app  # noqa: E402


@pytest.fixture(autouse=True)
def reset_database() -> None:
    TEST_ROOT.mkdir(parents=True, exist_ok=True)
    engine.dispose()
    database_file = TEST_ROOT / "test.db"
    for database_artifact in (
        database_file,
        database_file.with_name(f"{database_file.name}-shm"),
        database_file.with_name(f"{database_file.name}-wal"),
    ):
        database_artifact.unlink(missing_ok=True)
    upgrade_database()
    storage_root = Path(os.environ["BILLWEAVE_STORAGE_DIR"])
    if storage_root.exists():
        shutil.rmtree(storage_root)
    storage_root.mkdir(parents=True, exist_ok=True)
    for environment_name in (
        "BILLWEAVE_PLUGINS_DIR",
        "BILLWEAVE_PLUGIN_DATA_DIR",
        "BILLWEAVE_PLUGIN_CONFIG_DIR",
    ):
        runtime_root = Path(os.environ[environment_name])
        if runtime_root.exists():
            shutil.rmtree(runtime_root)
        runtime_root.mkdir(parents=True, exist_ok=True)


@pytest.fixture
def client() -> TestClient:
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def db_session():
    with SessionLocal() as session:
        yield session
