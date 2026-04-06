from datetime import date, datetime

from backend.app.models.enums import SettlementBatchStatus, SettlementMode, TransferStatus
from backend.app.schemas.common import APIModel
from backend.app.schemas.ledger import LedgerBalanceRow


class SettlementTransferRead(APIModel):
    id: int | None = None
    from_member_id: int
    to_member_id: int
    amount_cents: int
    status: TransferStatus | None = None
    created_at: datetime | None = None


class SettlementPreviewResponse(APIModel):
    scope_hash: str
    expense_ids: list[int]
    balances: list[LedgerBalanceRow]
    transfers: list[SettlementTransferRead]


class SettlementPreviewRequest(APIModel):
    expense_ids: list[int] | None = None


class SettlementConfirmRequest(APIModel):
    scope_hash: str
    mode: SettlementMode = SettlementMode.MANUAL
    note: str | None = None
    draft_batch_id: int | None = None
    expense_ids: list[int] | None = None


class SettlementBatchRead(APIModel):
    id: int
    ledger_id: int
    mode: SettlementMode
    period_start: date | None = None
    period_end: date | None = None
    status: SettlementBatchStatus
    scope_hash: str | None = None
    created_by_user_id: int | None = None
    created_at: datetime
    confirmed_at: datetime | None = None
    note: str | None = None
    expense_ids: list[int]
    transfers: list[SettlementTransferRead]
