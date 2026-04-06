from fastapi import APIRouter

from backend.app.api.deps import DBSession, SuperadminUser
from backend.app.api.serializers import serialize_group
from backend.app.schemas.user import UserGroupCreate, UserGroupMemberCreate, UserGroupRead
from backend.app.services.user_service import add_group_member, create_group, list_groups

router = APIRouter()


@router.get("", response_model=list[UserGroupRead])
def get_groups(db: DBSession, current_user: SuperadminUser) -> list[UserGroupRead]:
    del current_user
    return [serialize_group(group) for group in list_groups(db)]


@router.post("", response_model=UserGroupRead)
def post_group(payload: UserGroupCreate, db: DBSession, current_user: SuperadminUser) -> UserGroupRead:
    del current_user
    return serialize_group(create_group(db, payload))


@router.post("/{group_id}/members", response_model=UserGroupRead)
def post_group_member(group_id: int, payload: UserGroupMemberCreate, db: DBSession, current_user: SuperadminUser) -> UserGroupRead:
    del current_user
    return serialize_group(add_group_member(db, group_id, payload))

