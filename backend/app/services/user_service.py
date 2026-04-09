from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import hash_password, utcnow
from backend.app.models.enums import AccessRole, PermissionGroup
from backend.app.models.ledger import Ledger, LedgerUserAccess, LedgerUserPreference
from backend.app.models.user import User
from backend.app.schemas.user import PermissionGroupMemberRead, PermissionGroupRead, UserCreate, UserManagedLedgerRead, UserUpdate

PERMISSION_GROUP_LABELS = {
    PermissionGroup.SUPERADMIN: "superadmin",
    PermissionGroup.ADMIN: "admin",
    PermissionGroup.USER: "user",
}

PERMISSION_GROUP_DESCRIPTIONS = {
    PermissionGroup.SUPERADMIN: "系统初始化的超级管理员，固定不可编辑。",
    PermissionGroup.ADMIN: "可管理普通用户，但不能管理权限组。",
    PermissionGroup.USER: "普通用户，仅拥有业务页面访问权限。",
}


def _normalize_username(username: str) -> str:
    normalized = username.strip()
    if not normalized:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Username is required.")
    return normalized


def _normalize_email(email: str | None) -> str | None:
    if email is None:
        return None
    normalized = email.strip().lower()
    return normalized or None


def _validate_password(password: str) -> str:
    if len(password) < 8:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Password must be at least 8 characters.")
    return password


def _ensure_user_identity_available(
    db: Session,
    *,
    username: str,
    email: str | None,
    exclude_user_id: int | None = None,
) -> None:
    username_statement = select(User).where(User.username == username)
    if exclude_user_id is not None:
        username_statement = username_statement.where(User.id != exclude_user_id)
    existing = db.scalar(username_statement)
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already exists.")

    if email:
        email_statement = select(User).where(User.email == email)
        if exclude_user_id is not None:
            email_statement = email_statement.where(User.id != exclude_user_id)
        existing_email = db.scalar(email_statement)
        if existing_email:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists.")


def _require_user_management_access(actor: User) -> None:
    if actor.permission_group not in {PermissionGroup.SUPERADMIN, PermissionGroup.ADMIN}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrative permissions required.")


def _ensure_assignable_permission_group(actor: User, permission_group: PermissionGroup) -> None:
    if permission_group == PermissionGroup.SUPERADMIN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Superadmin users cannot be created or modified.")
    if actor.permission_group == PermissionGroup.ADMIN and permission_group != PermissionGroup.USER:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admins can only assign users to the user group.")


def _ensure_manageable_user(actor: User, target_user: User) -> None:
    _require_user_management_access(actor)
    if target_user.permission_group == PermissionGroup.SUPERADMIN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Superadmin users cannot be modified.")
    if actor.permission_group == PermissionGroup.ADMIN and target_user.permission_group != PermissionGroup.USER:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admins can only manage user-group users.")


def list_all_users(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.username)))


def list_manageable_users(db: Session, actor: User) -> list[User]:
    _require_user_management_access(actor)
    statement = select(User).order_by(User.username)
    if actor.permission_group == PermissionGroup.SUPERADMIN:
        statement = statement.where(User.permission_group != PermissionGroup.SUPERADMIN)
    else:
        statement = statement.where(User.permission_group == PermissionGroup.USER)
    return list(db.scalars(statement))


def get_manageable_user(db: Session, actor: User, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    _ensure_manageable_user(actor, user)
    return user


def create_user(db: Session, payload: UserCreate, *, actor: User) -> User:
    _require_user_management_access(actor)
    username = _normalize_username(payload.username)
    email = _normalize_email(payload.email)
    permission_group = payload.permission_group
    _ensure_assignable_permission_group(actor, permission_group)
    _ensure_user_identity_available(db, username=username, email=email)
    now = utcnow()
    user = User(
        username=username,
        email=email,
        password_hash=hash_password(_validate_password(payload.password)),
        is_active=payload.is_active,
        permission_group=permission_group,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def update_user(db: Session, user_id: int, payload: UserUpdate, *, actor: User) -> User:
    user = get_manageable_user(db, actor, user_id)

    if payload.is_active is False and actor.id == user_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="You cannot disable your own account.")

    fields_set = payload.model_fields_set
    next_username = _normalize_username(payload.username) if "username" in fields_set and payload.username is not None else user.username
    next_email = _normalize_email(payload.email) if "email" in fields_set else user.email
    next_permission_group = payload.permission_group if "permission_group" in fields_set and payload.permission_group is not None else user.permission_group
    _ensure_assignable_permission_group(actor, next_permission_group)
    _ensure_user_identity_available(db, username=next_username, email=next_email, exclude_user_id=user.id)

    user.username = next_username
    user.email = next_email
    user.permission_group = next_permission_group

    if "password" in fields_set and payload.password:
        user.password_hash = hash_password(_validate_password(payload.password))

    if "is_active" in fields_set and payload.is_active is not None:
        user.is_active = payload.is_active

    user.updated_at = utcnow()
    db.commit()
    db.refresh(user)
    return user


def list_permission_groups(db: Session) -> list[PermissionGroupRead]:
    users = list_all_users(db)
    member_map: dict[PermissionGroup, list[int]] = {
        PermissionGroup.SUPERADMIN: [],
        PermissionGroup.ADMIN: [],
        PermissionGroup.USER: [],
    }
    detailed_member_map: dict[PermissionGroup, list[PermissionGroupMemberRead]] = {
        PermissionGroup.SUPERADMIN: [],
        PermissionGroup.ADMIN: [],
        PermissionGroup.USER: [],
    }
    for user in users:
        member_map[user.permission_group].append(user.id)
        detailed_member_map[user.permission_group].append(
            PermissionGroupMemberRead(
                id=user.id,
                username=user.username,
                email=user.email,
                is_active=user.is_active,
                permission_group=user.permission_group,
            )
        )

    return [
        PermissionGroupRead(
            code=group,
            label=PERMISSION_GROUP_LABELS[group],
            description=PERMISSION_GROUP_DESCRIPTIONS[group],
            member_user_ids=member_map[group],
            members=detailed_member_map[group],
        )
        for group in (PermissionGroup.SUPERADMIN, PermissionGroup.ADMIN, PermissionGroup.USER)
    ]


def list_user_ledgers(db: Session, actor: User, user_id: int) -> list[UserManagedLedgerRead]:
    target_user = get_manageable_user(db, actor, user_id)
    ledgers = list(
        db.scalars(
            select(Ledger)
            .where(Ledger.created_by_user_id == target_user.id)
            .order_by(Ledger.name)
        )
    )
    return [
        UserManagedLedgerRead(
            ledger_id=ledger.id,
            ledger_name=ledger.name,
            currency=ledger.currency,
            access_role=AccessRole.MANAGER,
            is_owner=True,
        )
        for ledger in ledgers
    ]


def remove_user_from_ledger(db: Session, actor: User, user_id: int, ledger_id: int) -> None:
    target_user = get_manageable_user(db, actor, user_id)
    ledger = db.get(Ledger, ledger_id)
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger not found.")
    if ledger.created_by_user_id == target_user.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The ledger owner cannot be removed from their own ledger.",
        )

    access = db.scalar(
        select(LedgerUserAccess).where(
            LedgerUserAccess.ledger_id == ledger_id,
            LedgerUserAccess.user_id == target_user.id,
        )
    )
    if not access:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User ledger access not found.")

    preference = db.scalar(
        select(LedgerUserPreference).where(
            LedgerUserPreference.ledger_id == ledger_id,
            LedgerUserPreference.user_id == target_user.id,
        )
    )
    if preference is not None:
        db.delete(preference)

    db.delete(access)
    db.commit()
