from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession, SuperadminUser
from backend.app.api.serializers import serialize_user, serialize_user_option
from backend.app.schemas.user import UserCreate, UserOptionRead, UserRead, UserUpdate
from backend.app.services.user_service import create_user, list_users, update_user

router = APIRouter()


@router.get("/options", response_model=list[UserOptionRead])
def get_user_options(db: DBSession, current_user: CurrentUser) -> list[UserOptionRead]:
    del current_user
    return [serialize_user_option(user) for user in list_users(db) if user.is_active]


@router.get("", response_model=list[UserRead])
def get_users(db: DBSession, current_user: SuperadminUser) -> list[UserRead]:
    del current_user
    return [serialize_user(user) for user in list_users(db)]


@router.post("", response_model=UserRead)
def post_user(payload: UserCreate, db: DBSession, current_user: SuperadminUser) -> UserRead:
    del current_user
    return serialize_user(create_user(db, payload))


@router.patch("/{user_id}", response_model=UserRead)
def patch_user(user_id: int, payload: UserUpdate, db: DBSession, current_user: SuperadminUser) -> UserRead:
    return serialize_user(update_user(db, user_id, payload, acting_user_id=current_user.id))
