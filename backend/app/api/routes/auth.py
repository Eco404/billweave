from fastapi import APIRouter, Request, Response

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_current_user
from backend.app.core.config import get_settings
from backend.app.core.messages import build_message
from backend.app.schemas.auth import CurrentUserResponse, CurrentUserUpdateRequest, LoginRequest
from backend.app.schemas.common import MessageResponse
from backend.app.services.auth_service import (
    REMEMBER_ME_SESSION_TTL_HOURS,
    authenticate_user,
    create_session,
    revoke_other_sessions,
    revoke_session,
    update_current_user_account,
)

router = APIRouter()


@router.post("/login", response_model=CurrentUserResponse)
def login(payload: LoginRequest, response: Response, db: DBSession) -> CurrentUserResponse:
    user = authenticate_user(db, payload.username, payload.password)
    token, session = create_session(db, user, REMEMBER_ME_SESSION_TTL_HOURS if payload.remember_me else None)
    settings = get_settings()
    cookie_kwargs = {
        "key": settings.session_cookie_name,
        "value": token,
        "httponly": True,
        "secure": settings.app_env == "production",
        "samesite": "lax",
    }
    if payload.remember_me:
        cookie_kwargs["max_age"] = int((session.expires_at - session.created_at).total_seconds())
    response.set_cookie(**cookie_kwargs)
    return serialize_current_user(user)


@router.post("/logout", response_model=MessageResponse)
def logout(request: Request, response: Response, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    del current_user
    cookie_name = get_settings().session_cookie_name
    revoke_session(db, request.cookies.get(cookie_name))
    response.delete_cookie(cookie_name)
    return MessageResponse(message=build_message("message.auth.logged_out"))


@router.get("/me", response_model=CurrentUserResponse)
def me(current_user: CurrentUser) -> CurrentUserResponse:
    return serialize_current_user(current_user)


@router.patch("/me", response_model=CurrentUserResponse)
def patch_me(payload: CurrentUserUpdateRequest, db: DBSession, current_user: CurrentUser) -> CurrentUserResponse:
    return serialize_current_user(update_current_user_account(db, current_user, payload))


@router.post("/logout-other-sessions", response_model=MessageResponse)
def logout_other_sessions(request: Request, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    cookie_name = get_settings().session_cookie_name
    revoked_count = revoke_other_sessions(db, current_user.id, request.cookies.get(cookie_name))
    return MessageResponse(message=build_message("message.auth.other_sessions_revoked", count=revoked_count))
