from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import hash_password, utcnow
from backend.app.models.user import User
from backend.app.models.user_group import UserGroup, UserGroupMember
from backend.app.schemas.user import UserCreate, UserGroupCreate, UserGroupMemberCreate, UserUpdate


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


def list_users(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.username)))


def create_user(db: Session, payload: UserCreate) -> User:
    username = _normalize_username(payload.username)
    email = _normalize_email(payload.email)
    _ensure_user_identity_available(db, username=username, email=email)
    now = utcnow()
    user = User(
        username=username,
        email=email,
        password_hash=hash_password(_validate_password(payload.password)),
        is_active=payload.is_active,
        is_superadmin=False,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def set_user_active_state(db: Session, user_id: int, is_active: bool) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    user.is_active = is_active
    user.updated_at = utcnow()
    db.commit()
    db.refresh(user)
    return user


def update_user(db: Session, user_id: int, payload: UserUpdate, *, acting_user_id: int | None = None) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if payload.is_active is False and acting_user_id == user_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="You cannot disable your own account.")

    fields_set = payload.model_fields_set
    next_username = _normalize_username(payload.username) if "username" in fields_set and payload.username is not None else user.username
    next_email = _normalize_email(payload.email) if "email" in fields_set else user.email
    _ensure_user_identity_available(db, username=next_username, email=next_email, exclude_user_id=user.id)

    user.username = next_username
    user.email = next_email

    if "password" in fields_set and payload.password:
        user.password_hash = hash_password(_validate_password(payload.password))

    if "is_active" in fields_set and payload.is_active is not None:
        user.is_active = payload.is_active

    user.updated_at = utcnow()
    db.commit()
    db.refresh(user)
    return user


def list_groups(db: Session) -> list[UserGroup]:
    return list(
        db.scalars(
            select(UserGroup)
            .options(selectinload(UserGroup.members))
            .order_by(UserGroup.name)
        )
    )


def create_group(db: Session, payload: UserGroupCreate) -> UserGroup:
    existing = db.scalar(select(UserGroup).where(UserGroup.name == payload.name.strip()))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Group name already exists.")
    now = utcnow()
    group = UserGroup(
        name=payload.name.strip(),
        description=payload.description,
        created_at=now,
        updated_at=now,
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return group


def add_group_member(db: Session, group_id: int, payload: UserGroupMemberCreate) -> UserGroup:
    group = db.get(UserGroup, group_id)
    if not group:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found.")
    user = db.get(User, payload.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    existing = db.scalar(
        select(UserGroupMember).where(
            UserGroupMember.user_group_id == group_id,
            UserGroupMember.user_id == payload.user_id,
        )
    )
    if not existing:
        db.add(UserGroupMember(user_group_id=group_id, user_id=payload.user_id, created_at=utcnow()))
        group.updated_at = utcnow()
        db.commit()
    refreshed = db.scalar(select(UserGroup).options(selectinload(UserGroup.members)).where(UserGroup.id == group_id))
    assert refreshed is not None
    return refreshed
