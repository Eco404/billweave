from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.core.database import Base
from backend.app.models.enums import LocaleCode, PermissionGroup

if TYPE_CHECKING:
    from backend.app.models.ledger import LedgerUserAccess, LedgerUserPreference
    from backend.app.models.model_provider import ModelProviderConnection, ModelUserPluginPreference


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, index=True, nullable=True)
    password_hash: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    locale: Mapped[LocaleCode] = mapped_column(
        Enum(LocaleCode, native_enum=False),
        default=LocaleCode.ZH_CN,
        nullable=False,
    )
    permission_group: Mapped[PermissionGroup] = mapped_column(
        Enum(PermissionGroup, native_enum=False),
        default=PermissionGroup.USER,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    sessions: Mapped[list[UserSession]] = relationship(back_populates="user", cascade="all, delete-orphan")
    ledger_accesses: Mapped[list["LedgerUserAccess"]] = relationship(back_populates="user")
    ledger_preferences: Mapped[list["LedgerUserPreference"]] = relationship(back_populates="user")
    model_provider_connections: Mapped[list["ModelProviderConnection"]] = relationship(
        back_populates="owner_user",
        foreign_keys="ModelProviderConnection.owner_user_id",
    )
    model_plugin_preferences: Mapped[list["ModelUserPluginPreference"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )


class UserSession(Base):
    __tablename__ = "user_sessions"
    __table_args__ = (UniqueConstraint("session_token_hash", name="uq_user_sessions_token_hash"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    session_token_hash: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    user: Mapped[User] = relationship(back_populates="sessions")
