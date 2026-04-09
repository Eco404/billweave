from fastapi import APIRouter, Body

from backend.app.api.deps import CurrentUser, DBSession
from backend.app.api.serializers import serialize_batch
from backend.app.models.enums import AccessRole
from backend.app.schemas.settlement import (
    SettlementBatchRead,
    SettlementConfirmRequest,
    SettlementPreviewRequest,
    SettlementPreviewResponse,
    SettlementTransferRead,
)
from backend.app.services.access_service import require_ledger_role
from backend.app.services.settlement_service import (
    cancel_settlement_batch,
    confirm_settlement,
    get_settlement_batch,
    list_settlement_batches,
    preview_settlement,
    preview_settlement_batch_detail,
)

router = APIRouter()


@router.post("/settlements/preview", response_model=SettlementPreviewResponse)
def post_preview(
    ledger_id: int,
    db: DBSession,
    current_user: CurrentUser,
    payload: SettlementPreviewRequest = Body(default_factory=SettlementPreviewRequest),
) -> SettlementPreviewResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    preview = preview_settlement(db, ledger_id, payload.expense_ids)
    return SettlementPreviewResponse(
        scope_hash=preview["scope_hash"],
        expense_ids=preview["expense_ids"],
        balances=preview["balances"],
        transfers=[SettlementTransferRead.model_validate(item) for item in preview["transfers"]],
    )


@router.post("/settlement-batches/confirm", response_model=SettlementBatchRead)
def post_confirm(ledger_id: int, payload: SettlementConfirmRequest, db: DBSession, current_user: CurrentUser) -> SettlementBatchRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.MANAGER)
    return serialize_batch(confirm_settlement(db, ledger_id, current_user.id, payload))


@router.get("/settlement-batches", response_model=list[SettlementBatchRead])
def get_batches(ledger_id: int, db: DBSession, current_user: CurrentUser) -> list[SettlementBatchRead]:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return [serialize_batch(batch) for batch in list_settlement_batches(db, ledger_id)]


@router.get("/settlement-batches/{batch_id}", response_model=SettlementBatchRead)
def get_batch(ledger_id: int, batch_id: int, db: DBSession, current_user: CurrentUser) -> SettlementBatchRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    return serialize_batch(get_settlement_batch(db, ledger_id, batch_id))


@router.get("/settlement-batches/{batch_id}/detail-preview", response_model=SettlementPreviewResponse)
def get_batch_detail_preview(ledger_id: int, batch_id: int, db: DBSession, current_user: CurrentUser) -> SettlementPreviewResponse:
    require_ledger_role(db, current_user, ledger_id, AccessRole.VIEWER)
    preview = preview_settlement_batch_detail(db, ledger_id, batch_id)
    return SettlementPreviewResponse(
        scope_hash=preview["scope_hash"],
        expense_ids=preview["expense_ids"],
        balances=preview["balances"],
        transfers=[SettlementTransferRead.model_validate(item) for item in preview["transfers"]],
    )


@router.post("/settlement-batches/{batch_id}/cancel", response_model=SettlementBatchRead)
def post_cancel_batch(ledger_id: int, batch_id: int, db: DBSession, current_user: CurrentUser) -> SettlementBatchRead:
    require_ledger_role(db, current_user, ledger_id, AccessRole.MANAGER)
    return serialize_batch(cancel_settlement_batch(db, ledger_id, batch_id))
