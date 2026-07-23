from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.schemas.plugin import PluginConfigurationRead, PluginConfigurationUpdate
from backend.app.services.plugin_service import get_plugin_configuration, update_plugin_configuration


router = APIRouter()


@router.get("/{plugin_id}/config", response_model=PluginConfigurationRead)
def get_user_plugin_config(
    plugin_id: str,
    db: DBSession,
    current_user: CurrentUser,
) -> PluginConfigurationRead:
    return get_plugin_configuration(db, plugin_id, scope="user", user_id=current_user.id)


@router.put("/{plugin_id}/config", response_model=PluginConfigurationRead)
def put_user_plugin_config(
    plugin_id: str,
    payload: PluginConfigurationUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> PluginConfigurationRead:
    return update_plugin_configuration(db, plugin_id, payload.values, scope="user", user_id=current_user.id)
