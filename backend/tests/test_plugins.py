from __future__ import annotations

import json
import os
import sys
import zipfile
from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.plugins.manager import plugin_manager


def initialize_superadmin(client: TestClient) -> None:
    response = client.post(
        "/api/setup/initialize",
        json={"username": "admin", "password": "password123"},
    )
    assert response.status_code == 201, response.text


def build_plugin_archive(
    *,
    plugin_id: str = "demo-plugin",
    entrypoint: str = "demo_plugin:Plugin",
    module_source: str | None = None,
    wrapper: str | None = None,
    extra_files: dict[str, str] | None = None,
    manifest_extra: dict | None = None,
) -> bytes:
    manifest = {
        "id": plugin_id,
        "name": "Demo Plugin",
        "version": "1.2.3",
        "description": "Test plugin",
        "author": "BillWeave Tests",
        "entrypoint": entrypoint,
        "billweave_version": ">=0.1.0,<1.0.0",
        "capabilities": ["test.lifecycle"],
    }
    manifest.update(manifest_extra or {})
    source = module_source or """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        (self.context.data_dir / "enabled.txt").write_text("enabled", encoding="utf-8")

    def on_disable(self):
        (self.context.data_dir / "disabled.txt").write_text("disabled", encoding="utf-8")
"""
    prefix = f"{wrapper.rstrip('/')}/" if wrapper else ""
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(f"{prefix}plugin.json", json.dumps(manifest))
        archive.writestr(f"{prefix}demo_plugin.py", source)
        for file_name, content in (extra_files or {}).items():
            archive.writestr(f"{prefix}{file_name}", content)
    return buffer.getvalue()


def install(client: TestClient, archive: bytes, file_name: str = "plugin.zip"):
    return client.post(
        "/api/system/plugins/install",
        files={"file": (file_name, archive, "application/zip")},
    )


def test_plugin_install_lifecycle_and_preserved_data(client: TestClient) -> None:
    initialize_superadmin(client)

    install_response = install(client, build_plugin_archive(wrapper="demo-plugin-1.2.3"))
    assert install_response.status_code == 201, install_response.text
    installed = install_response.json()
    assert installed["plugin_id"] == "demo-plugin"
    assert installed["install_action"] == "installed"
    assert installed["runtime_state"] == "disabled"
    assert installed["is_enabled"] is False

    data_dir = Path(os.environ["BILLWEAVE_PLUGIN_DATA_DIR"]) / "demo-plugin"
    config_dir = Path(os.environ["BILLWEAVE_PLUGIN_CONFIG_DIR"]) / "demo-plugin"
    assert not (data_dir / "enabled.txt").exists()

    enable_response = client.post("/api/system/plugins/demo-plugin/enable")
    assert enable_response.status_code == 200, enable_response.text
    assert enable_response.json()["runtime_state"] == "enabled"
    assert (data_dir / "enabled.txt").read_text(encoding="utf-8") == "enabled"
    assert len(plugin_manager.get_capability_providers("test.lifecycle")) == 1

    disable_response = client.post("/api/system/plugins/demo-plugin/disable")
    assert disable_response.status_code == 200, disable_response.text
    assert disable_response.json()["runtime_state"] == "disabled"
    assert (data_dir / "disabled.txt").read_text(encoding="utf-8") == "disabled"
    assert plugin_manager.get_capability_providers("test.lifecycle") == ()

    uninstall_response = client.delete("/api/system/plugins/demo-plugin")
    assert uninstall_response.status_code == 200, uninstall_response.text
    assert client.get("/api/system/plugins").json() == []
    assert data_dir.exists()
    assert config_dir.exists()
    assert not (Path(os.environ["BILLWEAVE_PLUGINS_DIR"]) / "demo-plugin").exists()


def test_enabled_plugin_can_lazy_import_and_unload_private_modules(client: TestClient) -> None:
    initialize_superadmin(client)
    source = """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def read_lazy_value(self):
        from lazy_dependency import VALUE
        return VALUE
"""
    archive = build_plugin_archive(
        plugin_id="lazy-plugin",
        module_source=source,
        extra_files={"lazy_dependency.py": "VALUE = 'loaded lazily'\n"},
    )
    assert install(client, archive).status_code == 201
    assert client.post("/api/system/plugins/lazy-plugin/enable").status_code == 200

    provider = plugin_manager.get_capability_providers("test.lifecycle")[0]
    assert provider.read_lazy_value() == "loaded lazily"
    assert "lazy_dependency" in sys.modules

    assert client.post("/api/system/plugins/lazy-plugin/disable").status_code == 200
    assert "lazy_dependency" not in sys.modules


def test_plugin_uninstall_can_purge_data(client: TestClient) -> None:
    initialize_superadmin(client)
    assert install(client, build_plugin_archive()).status_code == 201
    data_dir = Path(os.environ["BILLWEAVE_PLUGIN_DATA_DIR"]) / "demo-plugin"
    config_dir = Path(os.environ["BILLWEAVE_PLUGIN_CONFIG_DIR"]) / "demo-plugin"

    response = client.delete("/api/system/plugins/demo-plugin?purge_data=true")

    assert response.status_code == 200, response.text
    assert not data_dir.exists()
    assert not config_dir.exists()


def test_plugin_management_requires_superadmin(client: TestClient) -> None:
    initialize_superadmin(client)
    create_response = client.post(
        "/api/users",
        json={
            "username": "admin-user",
            "password": "password123",
            "permission_group": "admin",
        },
    )
    assert create_response.status_code == 200, create_response.text
    client.post("/api/auth/logout")
    login_response = client.post(
        "/api/auth/login",
        json={"username": "admin-user", "password": "password123"},
    )
    assert login_response.status_code == 200, login_response.text

    assert client.get("/api/system/plugins").status_code == 403
    assert install(client, build_plugin_archive()).status_code == 403


def test_plugin_archive_rejects_path_traversal(client: TestClient) -> None:
    initialize_superadmin(client)
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("plugin.json", "{}")
        archive.writestr("../escaped.txt", "unsafe")

    response = install(client, buffer.getvalue())

    assert response.status_code == 422, response.text
    assert not (Path(os.environ["BILLWEAVE_PLUGINS_DIR"]).parent / "escaped.txt").exists()


def test_plugin_enable_failure_is_recorded_without_breaking_startup(client: TestClient) -> None:
    initialize_superadmin(client)
    source = """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def on_enable(self):
        raise RuntimeError("intentional startup failure")
"""
    assert install(client, build_plugin_archive(module_source=source)).status_code == 201

    enable_response = client.post("/api/system/plugins/demo-plugin/enable")
    assert enable_response.status_code == 422, enable_response.text
    plugin = client.get("/api/system/plugins").json()[0]
    assert plugin["is_enabled"] is True
    assert plugin["runtime_state"] == "error"
    assert "intentional startup failure" in plugin["last_error"]

    with TestClient(create_app()) as restarted_client:
        assert restarted_client.get("/health").status_code == 200


def test_plugin_duplicate_install_is_rejected(client: TestClient) -> None:
    initialize_superadmin(client)
    archive = build_plugin_archive()
    assert install(client, archive).status_code == 201

    duplicate_response = install(client, archive)

    assert duplicate_response.status_code == 409, duplicate_response.text
    assert duplicate_response.json()["detail"]["code"] == "error.plugin.version_not_newer"


def test_plugin_upgrade_preserves_disabled_state_and_plugin_data(client: TestClient) -> None:
    initialize_superadmin(client)
    installed_response = install(client, build_plugin_archive())
    assert installed_response.status_code == 201, installed_response.text
    installed = installed_response.json()

    data_dir = Path(os.environ["BILLWEAVE_PLUGIN_DATA_DIR"]) / "demo-plugin"
    config_dir = Path(os.environ["BILLWEAVE_PLUGIN_CONFIG_DIR"]) / "demo-plugin"
    (data_dir / "preserved.txt").write_text("data", encoding="utf-8")
    (config_dir / "preserved.txt").write_text("config", encoding="utf-8")

    upgrade_response = install(
        client,
        build_plugin_archive(
            module_source="""
from backend.app.plugins import BillWeavePlugin

VALUE = "upgraded"

class Plugin(BillWeavePlugin):
    pass
""",
            manifest_extra={"version": "1.3.0", "description": "Upgraded plugin"},
        ),
    )

    assert upgrade_response.status_code == 201, upgrade_response.text
    upgraded = upgrade_response.json()
    assert upgraded["install_action"] == "upgraded"
    assert upgraded["version"] == "1.3.0"
    assert upgraded["description"] == "Upgraded plugin"
    assert upgraded["installed_at"] == installed["installed_at"]
    assert upgraded["runtime_state"] == "disabled"
    assert upgraded["is_enabled"] is False
    assert (data_dir / "preserved.txt").read_text(encoding="utf-8") == "data"
    assert (config_dir / "preserved.txt").read_text(encoding="utf-8") == "config"
    assert "upgraded" in (
        Path(os.environ["BILLWEAVE_PLUGINS_DIR"]) / "demo-plugin" / "demo_plugin.py"
    ).read_text(encoding="utf-8")


def test_enabled_plugin_upgrade_reloads_new_version(client: TestClient) -> None:
    initialize_superadmin(client)
    source = """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        (self.context.data_dir / "active-version.txt").write_text(self.context.plugin_version, encoding="utf-8")
"""
    assert install(client, build_plugin_archive(module_source=source)).status_code == 201
    assert client.post("/api/system/plugins/demo-plugin/enable").status_code == 200

    upgrade_response = install(
        client,
        build_plugin_archive(module_source=source, manifest_extra={"version": "2.0.0"}),
    )

    assert upgrade_response.status_code == 201, upgrade_response.text
    upgraded = upgrade_response.json()
    assert upgraded["install_action"] == "upgraded"
    assert upgraded["version"] == "2.0.0"
    assert upgraded["is_enabled"] is True
    assert upgraded["runtime_state"] == "enabled"
    data_dir = Path(os.environ["BILLWEAVE_PLUGIN_DATA_DIR"]) / "demo-plugin"
    assert (data_dir / "active-version.txt").read_text(encoding="utf-8") == "2.0.0"
    providers = plugin_manager.get_capability_provider_records("test.lifecycle")
    assert len(providers) == 1
    assert providers[0].plugin_version == "2.0.0"


def test_plugin_upgrade_failure_restores_enabled_previous_version(client: TestClient) -> None:
    initialize_superadmin(client)
    old_source = """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        (self.context.data_dir / "active-version.txt").write_text(self.context.plugin_version, encoding="utf-8")
"""
    failing_source = """
from backend.app.plugins import BillWeavePlugin

class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        raise RuntimeError("upgrade activation failed")
"""
    assert install(client, build_plugin_archive(module_source=old_source)).status_code == 201
    assert client.post("/api/system/plugins/demo-plugin/enable").status_code == 200

    upgrade_response = install(
        client,
        build_plugin_archive(module_source=failing_source, manifest_extra={"version": "1.3.0"}),
    )

    assert upgrade_response.status_code == 422, upgrade_response.text
    assert upgrade_response.json()["detail"]["code"] == "error.plugin.upgrade_failed"
    installed = client.get("/api/system/plugins").json()[0]
    assert installed["version"] == "1.2.3"
    assert installed["is_enabled"] is True
    assert installed["runtime_state"] == "enabled"
    data_dir = Path(os.environ["BILLWEAVE_PLUGIN_DATA_DIR"]) / "demo-plugin"
    assert (data_dir / "active-version.txt").read_text(encoding="utf-8") == "1.2.3"
    assert len(plugin_manager.get_capability_providers("test.lifecycle")) == 1


def test_plugin_downgrade_is_rejected(client: TestClient) -> None:
    initialize_superadmin(client)
    assert install(client, build_plugin_archive()).status_code == 201

    response = install(client, build_plugin_archive(manifest_extra={"version": "1.2.2"}))

    assert response.status_code == 409, response.text
    assert response.json()["detail"] == {
        "code": "error.plugin.version_not_newer",
        "params": {"current_version": "1.2.3", "new_version": "1.2.2"},
    }


def test_enabled_plugin_webui_actions_are_authenticated_and_delegated(client: TestClient) -> None:
    initialize_superadmin(client)
    source = """
from backend.app.plugins import BillWeavePlugin, PluginWebUIError

class Plugin(BillWeavePlugin):
    def handle_webui_action(self, action, payload):
        if action != "echo":
            raise PluginWebUIError("Unsupported action")
        return {"echo": payload}
"""
    archive = build_plugin_archive(
        module_source=source,
        manifest_extra={"webui": "webui.html"},
        extra_files={"webui.html": "<!doctype html><title>Demo</title>"},
    )
    assert install(client, archive).status_code == 201

    assert client.get("/api/system/plugins/demo-plugin/webui").status_code == 409
    assert client.post(
        "/api/system/plugins/demo-plugin/webui/actions/echo",
        json={"payload": {"value": 1}},
    ).status_code == 409

    assert client.post("/api/system/plugins/demo-plugin/enable").status_code == 200
    assert client.get("/api/system/plugins/demo-plugin/webui").status_code == 200
    action_response = client.post(
        "/api/system/plugins/demo-plugin/webui/actions/echo",
        json={"payload": {"value": 1}},
    )
    assert action_response.status_code == 200, action_response.text
    assert action_response.json() == {"data": {"echo": {"value": 1}}}

    invalid_response = client.post(
        "/api/system/plugins/demo-plugin/webui/actions/UPPERCASE",
        json={"payload": {}},
    )
    assert invalid_response.status_code == 422
