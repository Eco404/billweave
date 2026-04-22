from datetime import datetime

from fastapi import APIRouter, Query

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_expense
from backend.app.core.messages import build_message
from backend.app.models.enums import AccessRole
from backend.app.schemas.common import MessageResponse
from backend.app.schemas.expense import ExpenseCreate, ExpensePageRead, ExpenseRead, ExpenseUpdate
from backend.app.services.access_service import require_ledger_role
from backend.app.services.expense_service import (
    assert_expense_write_permission,
    create_expense,
    delete_expense,
    get_expense,
    list_expenses,
    list_expenses_page,
    update_expense,
)

router = APIRouter()


@router.get("", response_model=list[ExpenseRead])
def get_expenses(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[ExpenseRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [serialize_expense(db, expense) for expense in list_expenses(db, ledger_id)]


@router.get("/page", response_model=ExpensePageRead)
def get_expenses_page(
    ledger_id: int,
    db: DBSession,
    current_user: CurrentUser,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
    keyword: str | None = Query(default=None),
    payer_member_id: int | None = Query(default=None),
    consumer_member_id: int | None = Query(default=None),
    lock_state: str = Query(default="all", pattern="^(all|locked|unlocked)$"),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
) -> ExpensePageRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    page = list_expenses_page(
        db,
        ledger_id,
        offset=offset,
        limit=limit,
        keyword=keyword,
        payer_member_id=payer_member_id,
        consumer_member_id=consumer_member_id,
        lock_state=lock_state,
        date_from=date_from,
        date_to=date_to,
    )
    return ExpensePageRead(
        items=[serialize_expense(db, expense) for expense in page.items],
        offset=page.offset,
        limit=page.limit,
        has_more=page.has_more,
        next_offset=page.next_offset,
    )


@router.post("", response_model=ExpenseRead)
def post_expense(ledger_id: int, payload: ExpenseCreate, db: DBSession, current_user: CurrentUser) -> ExpenseRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    return serialize_expense(db, create_expense(db, ledger_id, current_user.id, payload))


@router.get("/{expense_id}", response_model=ExpenseRead)
def get_expense_route(ledger_id: int, expense_id: int, db: DBSession, current_user: CurrentUser) -> ExpenseRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return serialize_expense(db, get_expense(db, ledger_id, expense_id))


@router.patch("/{expense_id}", response_model=ExpenseRead)
def patch_expense(ledger_id: int, expense_id: int, payload: ExpenseUpdate, db: DBSession, current_user: CurrentUser) -> ExpenseRead:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    assert_expense_write_permission(
        db,
        ledger_id,
        expense_id,
        actor_user_id=current_user.id,
        actor_role=actual_role,
    )
    return serialize_expense(db, update_expense(db, ledger_id, expense_id, current_user.id, payload))


@router.delete("/{expense_id}", response_model=MessageResponse)
def remove_expense(ledger_id: int, expense_id: int, db: DBSession, current_user: CurrentUser) -> MessageResponse:
    actual_role = require_ledger_role(db, current_user, ledger_id, AccessRole.EDITOR)
    assert_expense_write_permission(
        db,
        ledger_id,
        expense_id,
        actor_user_id=current_user.id,
        actor_role=actual_role,
    )
    delete_expense(db, ledger_id, expense_id)
    return MessageResponse(message=build_message("message.expense.deleted"))
