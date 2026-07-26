from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.schemas.plugin import RuntimeCapabilitiesRead
from backend.app.services.plugin_service import list_runtime_capabilities


router = APIRouter()


@router.get("", response_model=RuntimeCapabilitiesRead)
def get_runtime_capabilities(db: DBSession, current_user: CurrentUser) -> RuntimeCapabilitiesRead:
    return list_runtime_capabilities(db, requesting_user_id=current_user.id)
