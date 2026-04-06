from datetime import datetime

from backend.app.schemas.common import APIModel


class UserRead(APIModel):
    id: int
    username: str
    email: str | None = None
    is_active: bool
    is_superadmin: bool
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime | None = None


class UserOptionRead(APIModel):
    id: int
    username: str
    email: str | None = None
    is_active: bool


class UserCreate(APIModel):
    username: str
    email: str | None = None
    password: str
    is_active: bool = True


class UserStateUpdate(APIModel):
    is_active: bool


class UserUpdate(APIModel):
    username: str | None = None
    email: str | None = None
    password: str | None = None
    is_active: bool | None = None


class UserGroupRead(APIModel):
    id: int
    name: str
    description: str | None = None
    created_at: datetime
    updated_at: datetime
    member_user_ids: list[int]


class UserGroupCreate(APIModel):
    name: str
    description: str | None = None


class UserGroupMemberCreate(APIModel):
    user_id: int
