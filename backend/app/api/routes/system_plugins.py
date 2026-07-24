from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import FileResponse

from backend.app.api.deps import DBSession, SuperadminUser
from backend.app.core.messages import build_message
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.plugin import (
    InstalledPluginRead,
    PluginConfigurationRead,
    PluginConfigurationUpdate,
    PluginWebUIActionRequest,
    PluginWebUIActionResponse,
)
from backend.app.services.plugin_service import (
    disable_plugin,
    enable_plugin,
    execute_plugin_webui_action,
    install_plugin,
    list_plugins,
    get_plugin_configuration,
    get_plugin_webui_path,
    uninstall_plugin,
    update_plugin_configuration,
)


router = APIRouter()


@router.get("/{plugin_id}/config", response_model=PluginConfigurationRead)
def get_system_plugin_config(plugin_id: str, db: DBSession, current_user: SuperadminUser) -> PluginConfigurationRead:
    del current_user
    return get_plugin_configuration(db, plugin_id, scope="system")


@router.put("/{plugin_id}/config", response_model=PluginConfigurationRead)
def put_system_plugin_config(
    plugin_id: str,
    payload: PluginConfigurationUpdate,
    db: DBSession,
    current_user: SuperadminUser,
) -> PluginConfigurationRead:
    del current_user
    return update_plugin_configuration(db, plugin_id, payload.values, scope="system")


@router.get("/{plugin_id}/webui")
def get_system_plugin_webui(plugin_id: str, db: DBSession, current_user: SuperadminUser) -> FileResponse:
    del current_user
    return FileResponse(get_plugin_webui_path(db, plugin_id), media_type="text/html")


@router.post("/{plugin_id}/webui/actions/{action}", response_model=PluginWebUIActionResponse)
def post_system_plugin_webui_action(
    plugin_id: str,
    action: str,
    payload: PluginWebUIActionRequest,
    db: DBSession,
    current_user: SuperadminUser,
) -> PluginWebUIActionResponse:
    del current_user
    return PluginWebUIActionResponse(data=execute_plugin_webui_action(db, plugin_id, action, payload.payload))


@router.get("", response_model=list[InstalledPluginRead])
def get_plugins(db: DBSession, current_user: SuperadminUser) -> list[InstalledPluginRead]:
    del current_user
    return list_plugins(db)


@router.post("/install", response_model=InstalledPluginRead, status_code=201)
async def post_plugin_install(
    db: DBSession,
    current_user: SuperadminUser,
    file: UploadFile = File(...),
) -> InstalledPluginRead:
    del current_user
    return await install_plugin(db, file)


@router.post("/{plugin_id}/enable", response_model=InstalledPluginRead)
def post_plugin_enable(plugin_id: str, db: DBSession, current_user: SuperadminUser) -> InstalledPluginRead:
    del current_user
    return enable_plugin(db, plugin_id)


@router.post("/{plugin_id}/disable", response_model=InstalledPluginRead)
def post_plugin_disable(plugin_id: str, db: DBSession, current_user: SuperadminUser) -> InstalledPluginRead:
    del current_user
    return disable_plugin(db, plugin_id)


@router.delete("/{plugin_id}", response_model=MessageResponse)
def delete_plugin(
    plugin_id: str,
    db: DBSession,
    current_user: SuperadminUser,
    purge_data: bool = Query(default=False),
) -> MessageResponse:
    del current_user
    uninstall_plugin(db, plugin_id, purge_data=purge_data)
    return MessageResponse(message=build_message("message.plugin.uninstalled"))
