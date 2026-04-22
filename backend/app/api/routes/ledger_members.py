from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_ledger_member
from backend.app.core.messages import build_message
from backend.app.models.enums import AccessRole
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.ledger import LedgerMemberCreate, LedgerMemberRead, LedgerMemberUpdate
from backend.app.services.access_service import require_ledger_role
from backend.app.services.ledger_service import create_ledger_member, delete_ledger_member, list_ledger_members, update_ledger_member

router = APIRouter()


@router.get("", response_model=list[LedgerMemberRead])
def get_members(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[LedgerMemberRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [serialize_ledger_member(member) for member in list_ledger_members(db, ledger_id)]


@router.post("", response_model=LedgerMemberRead)
def post_member(ledger_id: int, payload: LedgerMemberCreate, db: DBSession, current_user: CurrentUser) -> LedgerMemberRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return serialize_ledger_member(create_ledger_member(db, ledger_id, payload))


@router.patch("/{member_id}", response_model=LedgerMemberRead)
def patch_member(ledger_id: int, member_id: int, payload: LedgerMemberUpdate, db: DBSession, current_user: CurrentUser) -> LedgerMemberRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return serialize_ledger_member(update_ledger_member(db, ledger_id, member_id, payload))


@router.delete("/{member_id}", response_model=MessageResponse)
def delete_member(ledger_id: int, member_id: int, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    delete_ledger_member(db, ledger_id, member_id)
    return MessageResponse(message=build_message("message.ledger.member.deleted"))
