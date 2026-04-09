from fastapi import APIRouter
from fastapi import HTTPException, status

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.models.enums import PermissionGroup
from backend.app.schemas.user import PermissionGroupRead
from backend.app.services.user_service import list_permission_groups

router = APIRouter()


@router.get("", response_model=list[PermissionGroupRead])
def get_permission_groups(db: DBSession, current_user: CurrentUser) -> list[PermissionGroupRead]:
    if current_user.permission_group != PermissionGroup.SUPERADMIN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Super administrator permissions required.")
    return list_permission_groups(db)
