from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from backend.app.core.security import (
    build_session_expiry,
    generate_session_token,
    hash_password,
    hash_session_token,
    utcnow,
    verify_password,
)
from backend.app.models.enums import PermissionGroup
from backend.app.models.user import User, UserSession
from backend.app.schemas.setup import SetupInitializeRequest
from backend.app.schemas.auth import CurrentUserUpdateRequest


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def is_initialized(db: Session) -> bool:
    return bool(
        db.scalar(
            select(func.count()).select_from(User).where(User.permission_group == PermissionGroup.SUPERADMIN)
        )
    )


def initialize_superadmin(db: Session, payload: SetupInitializeRequest) -> User:
    if is_initialized(db):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="System already initialized.")
    now = utcnow()
    user = User(
        username=payload.username.strip(),
        email=payload.email.strip().lower() if payload.email else None,
        password_hash=hash_password(payload.password),
        is_active=True,
        permission_group=PermissionGroup.SUPERADMIN,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def authenticate_user(db: Session, username: str, password: str) -> User:
    user = db.scalar(select(User).where(User.username == username.strip()))
    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="User account is inactive.")
    user.last_login_at = utcnow()
    user.updated_at = utcnow()
    db.commit()
    db.refresh(user)
    return user


def create_session(db: Session, user: User) -> tuple[str, UserSession]:
    token = generate_session_token()
    now = utcnow()
    session = UserSession(
        user_id=user.id,
        session_token_hash=hash_session_token(token),
        expires_at=build_session_expiry(),
        created_at=now,
        last_seen_at=now,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return token, session


def revoke_other_sessions(db: Session, user_id: int, current_token: str | None) -> int:
    statement = delete(UserSession).where(UserSession.user_id == user_id)
    if current_token:
        statement = statement.where(UserSession.session_token_hash != hash_session_token(current_token))
    result = db.execute(statement)
    db.commit()
    return int(result.rowcount or 0)


def get_user_by_session_token(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    session = db.scalar(select(UserSession).where(UserSession.session_token_hash == hash_session_token(token)))
    if not session:
        return None
    if _as_utc(session.expires_at) <= utcnow():
        db.delete(session)
        db.commit()
        return None
    user = db.get(User, session.user_id)
    if not user or not user.is_active:
        return None
    session.last_seen_at = utcnow()
    db.commit()
    return user


def revoke_session(db: Session, token: str | None) -> None:
    if not token:
        return
    session = db.scalar(select(UserSession).where(UserSession.session_token_hash == hash_session_token(token)))
    if session:
        db.delete(session)
        db.commit()


def update_current_user_account(db: Session, user: User, payload: CurrentUserUpdateRequest) -> User:
    fields_set = payload.model_fields_set
    next_username = payload.username.strip() if "username" in fields_set and payload.username is not None else user.username
    next_email = payload.email.strip().lower() if "email" in fields_set and payload.email is not None else user.email
    next_email = next_email or None

    if not next_username:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Username is required.")

    existing_user = db.scalar(select(User).where(User.username == next_username, User.id != user.id))
    if existing_user:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already exists.")

    if next_email:
        existing_email = db.scalar(select(User).where(User.email == next_email, User.id != user.id))
        if existing_email:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists.")

    wants_password_change = bool(payload.new_password)
    if wants_password_change:
        if not payload.current_password:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Current password is required.")
        if not verify_password(payload.current_password, user.password_hash):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Current password is incorrect.")
        if len(payload.new_password) < 8:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Password must be at least 8 characters.")
        user.password_hash = hash_password(payload.new_password)
    elif "current_password" in fields_set and payload.current_password:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="New password is required.")

    user.username = next_username
    user.email = next_email
    user.updated_at = utcnow()
    db.commit()
    db.refresh(user)
    return user
