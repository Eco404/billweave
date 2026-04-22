from fastapi import APIRouter, status

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.core.messages import raise_app_error
from backend.app.models.enums import PermissionGroup
from backend.app.schemas.user import PermissionGroupRead
from backend.app.services.user_service import list_permission_groups

router = APIRouter()


@router.get("", response_model=list[PermissionGroupRead])
def get_permission_groups(db: DBSession, current_user: CurrentUser) -> list[PermissionGroupRead]:
    if current_user.permission_group != PermissionGroup.SUPERADMIN:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.auth.superadmin_required")
    return list_permission_groups(db)
