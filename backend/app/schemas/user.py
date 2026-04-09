from datetime import datetime

from backend.app.models.enums import AccessRole, PermissionGroup
from backend.app.schemas.common import APIModel


class UserRead(APIModel):
    id: int
    username: str
    email: str | None = None
    is_active: bool
    permission_group: PermissionGroup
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
    permission_group: PermissionGroup = PermissionGroup.USER


class UserStateUpdate(APIModel):
    is_active: bool


class UserUpdate(APIModel):
    username: str | None = None
    email: str | None = None
    password: str | None = None
    is_active: bool | None = None
    permission_group: PermissionGroup | None = None


class PermissionGroupRead(APIModel):
    code: PermissionGroup
    label: str
    description: str | None = None
    member_user_ids: list[int]
    members: list["PermissionGroupMemberRead"]


class PermissionGroupMemberRead(APIModel):
    id: int
    username: str
    email: str | None = None
    is_active: bool
    permission_group: PermissionGroup


class UserManagedLedgerRead(APIModel):
    ledger_id: int
    ledger_name: str
    currency: str
    access_role: AccessRole
    is_owner: bool
