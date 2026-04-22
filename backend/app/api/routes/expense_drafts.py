from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.core.messages import build_message
from backend.app.models.enums import AccessRole
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.expense_draft import ExpenseDraftRead, ExpenseDraftUpsert
from backend.app.services.access_service import require_ledger_role
from backend.app.services.expense_draft_service import (
    create_expense_draft,
    delete_expense_draft,
    get_expense_draft,
    list_expense_drafts,
    update_expense_draft,
)

router = APIRouter()


@router.get("", response_model=list[ExpenseDraftRead])
def get_expense_drafts(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[ExpenseDraftRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return [ExpenseDraftRead.model_validate(item) for item in list_expense_drafts(db, ledger_id)]


@router.get("/{draft_id}", response_model=ExpenseDraftRead)
def get_expense_draft_route(
    ledger_id: int,
    draft_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> ExpenseDraftRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return ExpenseDraftRead.model_validate(get_expense_draft(db, ledger_id, draft_id))


@router.post("", response_model=ExpenseDraftRead)
def post_expense_draft(
    ledger_id: int,
    payload: ExpenseDraftUpsert,
    db: DBSession,
    current_user: CurrentUser,
) -> ExpenseDraftRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return ExpenseDraftRead.model_validate(create_expense_draft(db, ledger_id, current_user.id, payload))


@router.patch("/{draft_id}", response_model=ExpenseDraftRead)
def patch_expense_draft(
    ledger_id: int,
    draft_id: int,
    payload: ExpenseDraftUpsert,
    db: DBSession,
    current_user: CurrentUser,
) -> ExpenseDraftRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return ExpenseDraftRead.model_validate(update_expense_draft(db, ledger_id, draft_id, payload))


@router.delete("/{draft_id}", response_model=MessageResponse)
def remove_expense_draft(
    ledger_id: int,
    draft_id: int,
    db: DBSession,
    current_user: CurrentUser,
) -> MessageResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    delete_expense_draft(db, ledger_id, draft_id)
    return MessageResponse(message=build_message("message.expense_draft.deleted"))
