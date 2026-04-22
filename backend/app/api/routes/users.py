from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_user, serialize_user_option
from backend.app.core.messages import build_message
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.user import UserCreate, UserManagedLedgerRead, UserOptionRead, UserRead, UserUpdate
from backend.app.services.user_service import (
    create_user,
    get_manageable_user,
    list_all_users,
    list_manageable_users,
    list_user_ledgers,
    remove_user_from_ledger,
    update_user,
)

router = APIRouter()


@router.get("/options", response_model=list[UserOptionRead])
def get_user_options(db: DBSession, current_user: CurrentUser) -> list[UserOptionRead]:
    del current_user
    return [serialize_user_option(user) for user in list_all_users(db) if user.is_active]


@router.get("", response_model=list[UserRead])
def get_users(db: DBSession, current_user: CurrentUser) -> list[UserRead]:
    return [serialize_user(user) for user in list_manageable_users(db, current_user)]


@router.get("/{user_id}", response_model=UserRead)
def get_user_detail(user_id: int, db: DBSession, current_user: CurrentUser) -> UserRead:
    return serialize_user(get_manageable_user(db, current_user, user_id))


@router.post("", response_model=UserRead)
def post_user(payload: UserCreate, db: DBSession, current_user: CurrentUser) -> UserRead:
    return serialize_user(create_user(db, payload, actor=current_user))


@router.patch("/{user_id}", response_model=UserRead)
def patch_user(user_id: int, payload: UserUpdate, db: DBSession, current_user: CurrentUser) -> UserRead:
    return serialize_user(update_user(db, user_id, payload, actor=current_user))


@router.get("/{user_id}/ledgers", response_model=list[UserManagedLedgerRead])
def get_user_ledgers(user_id: int, db: DBSession, current_user: CurrentUser) -> list[UserManagedLedgerRead]:
    return list_user_ledgers(db, current_user, user_id)


@router.delete("/{user_id}/ledgers/{ledger_id}", response_model=MessageResponse)
def delete_user_ledger_access(user_id: int, ledger_id: int, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    remove_user_from_ledger(db, current_user, user_id, ledger_id)
    return MessageResponse(message=build_message("message.user.removed_from_ledger"))
