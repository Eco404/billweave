from typing import Annotated

from fastapi import Cookie, Depends, status
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.database import get_db_session
from backend.app.core.messages import raise_app_error
from backend.app.models.enums import PermissionGroup
from backend.app.models.user import User
from backend.app.services.auth_service import get_user_by_session_token

DBSession = Annotated[Session, Depends(get_db_session)]


def get_current_user(
    db: DBSession,
    session_token: Annotated[str | None, Cookie(alias=get_settings().session_cookie_name)] = None,
) -> User:
    user = get_user_by_session_token(db, session_token)
    if not user:
        raise_app_error(status.HTTP_401_UNAUTHORIZED, "error.auth.authentication_required")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_superadmin(user: CurrentUser) -> User:
    if user.permission_group != PermissionGroup.SUPERADMIN:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.auth.superadmin_required")
    return user


SuperadminUser = Annotated[User, Depends(require_superadmin)]


def require_admin_or_superadmin(user: CurrentUser) -> User:
    if user.permission_group not in {PermissionGroup.SUPERADMIN, PermissionGroup.ADMIN}:
        raise_app_error(status.HTTP_403_FORBIDDEN, "error.auth.admin_required")
    return user


AdminOrSuperadminUser = Annotated[User, Depends(require_admin_or_superadmin)]
