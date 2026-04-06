from fastapi import APIRouter, Response, status

from backend.app.api.deps import DBSession
from backend.app.api.serializers import serialize_current_user
from backend.app.core.config import get_settings
from backend.app.schemas.auth import CurrentUserResponse
from backend.app.services.auth_service import create_session, initialize_superadmin, is_initialized
from backend.app.schemas.setup import SetupInitializeRequest, SetupStatusResponse

router = APIRouter()


@router.get("/status", response_model=SetupStatusResponse)
def setup_status(db: DBSession) -> SetupStatusResponse:
    return SetupStatusResponse(initialized=is_initialized(db))


@router.post("/initialize", response_model=CurrentUserResponse, status_code=status.HTTP_201_CREATED)
def initialize(payload: SetupInitializeRequest, response: Response, db: DBSession):
    user = initialize_superadmin(db, payload)
    token, session = create_session(db, user)
    settings = get_settings()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        httponly=True,
        secure=settings.app_env == "production",
        samesite="lax",
        max_age=int((session.expires_at - session.created_at).total_seconds()),
    )
    return serialize_current_user(user)
