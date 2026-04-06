from datetime import datetime

from backend.app.schemas.common import APIModel


class LoginRequest(APIModel):
    username: str
    password: str
    remember_me: bool = True


class CurrentUserResponse(APIModel):
    id: int
    username: str
    email: str | None = None
    is_active: bool
    is_superadmin: bool
    last_login_at: datetime | None = None


class CurrentUserUpdateRequest(APIModel):
    username: str | None = None
    email: str | None = None
    current_password: str | None = None
    new_password: str | None = None
