from fastapi import APIRouter

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_ledger
from backend.app.core.messages import build_message
from backend.app.models.enums import AccessRole
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.ledger import (
    LedgerAccessUpdate,
    LedgerBalanceRow,
    LedgerCreate,
    LedgerPreferenceUpdate,
    LedgerRead,
    LedgerUpdate,
)
from backend.app.services.access_service import require_ledger_owner, require_ledger_role
from backend.app.services.expense_service import list_available_expenses, preview_from_expenses
from backend.app.services.ledger_service import (
    create_ledger,
    delete_ledger,
    get_ledger_detail,
    list_ledgers,
    role_for_user_in_ledger,
    update_ledger,
    update_ledger_access,
    update_ledger_preference,
)

router = APIRouter()


@router.get("", response_model=list[LedgerRead])
def get_ledgers(db: DBSession, current_user: CurrentUser) -> list[LedgerRead]:
    ledgers = list_ledgers(db, current_user)
    return [serialize_ledger(ledger, role_for_user_in_ledger(db, current_user, ledger), current_user.id) for ledger in ledgers]


@router.post("", response_model=LedgerRead)
def post_ledger(payload: LedgerCreate, db: DBSession, current_user: CurrentUser) -> LedgerRead:
    ledger = create_ledger(db, current_user, payload)
    return serialize_ledger(ledger, role_for_user_in_ledger(db, current_user, ledger), current_user.id)


@router.get("/{ledger_id}", response_model=LedgerRead)
def get_ledger_route(ledger_id: int, db: DBSession, current_user: CurrentUser) -> LedgerRead:
    role = require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    ledger = get_ledger_detail(db, ledger_id)
    return serialize_ledger(ledger, role, current_user.id)


@router.patch("/{ledger_id}", response_model=LedgerRead)
def patch_ledger(ledger_id: int, payload: LedgerUpdate, db: DBSession, current_user: CurrentUser) -> LedgerRead:
    role = require_ledger_role(db, current_user, ledger_id, AccessRole.MANAGER)
    del role
    ledger = update_ledger(db, ledger_id, payload)
    return serialize_ledger(ledger, role_for_user_in_ledger(db, current_user, ledger), current_user.id)


@router.put("/{ledger_id}/access", response_model=LedgerRead)
def put_ledger_access(ledger_id: int, payload: LedgerAccessUpdate, db: DBSession, current_user: CurrentUser) -> LedgerRead:
    role = require_ledger_role(db, current_user, ledger_id, AccessRole.MANAGER)
    del role
    ledger = update_ledger_access(db, ledger_id, current_user, payload)
    return serialize_ledger(ledger, role_for_user_in_ledger(db, current_user, ledger), current_user.id)


@router.patch("/{ledger_id}/preferences", response_model=LedgerRead)
def patch_ledger_preferences(
    ledger_id: int,
    payload: LedgerPreferenceUpdate,
    db: DBSession,
    current_user: CurrentUser,
) -> LedgerRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    ledger = update_ledger_preference(db, ledger_id, current_user, payload)
    return serialize_ledger(ledger, role_for_user_in_ledger(db, current_user, ledger), current_user.id)


@router.get("/{ledger_id}/balances", response_model=list[LedgerBalanceRow])
def get_balances(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[LedgerBalanceRow]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    preview = preview_from_expenses(db, ledger_id, list_available_expenses(db, ledger_id))
    return [LedgerBalanceRow.model_validate(item) for item in preview["balances"]]


@router.delete("/{ledger_id}", response_model=MessageResponse)
def remove_ledger(ledger_id: int, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    require_ledger_owner(db, current_user, ledger_id)
    delete_ledger(db, ledger_id)
    return MessageResponse(message=build_message("message.ledger.deleted"))
