from fastapi import APIRouter, File, Query, UploadFile

from backend.app.api.deps import DBSession, SuperadminUser
from backend.app.core.messages import build_message
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.plugin import InstalledPluginRead
from backend.app.services.plugin_service import (
    disable_plugin,
    enable_plugin,
    install_plugin,
    list_plugins,
    uninstall_plugin,
)


router = APIRouter()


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
