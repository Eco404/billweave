from datetime import datetime

from pydantic import Field

from backend.app.models.enums import ExpensePayerMode, ExpenseSourceType
from backend.app.schemas.common import APIModel


class ExpenseParticipantAmountInput(APIModel):
    member_id: int
    amount_cents: int


class AllocationSourceItemInput(APIModel):
    item_id: str
    name: str
    amount_cents: int
    kind: str | None = None
    raw_text: str | None = None
    search_query: str | None = None
    inferred_name: str | None = None
    parent_item_id: str | None = None


class CommonShareParticipantInput(APIModel):
    member_id: int
    weight: int


class CommonShareInput(APIModel):
    amount_cents: int
    participants: list[CommonShareParticipantInput]
    source_items: list[AllocationSourceItemInput] = Field(default_factory=list)


class DirectShareInput(ExpenseParticipantAmountInput):
    source_items: list[AllocationSourceItemInput] = Field(default_factory=list)


class AllocationInputSnapshot(APIModel):
    direct_shares: list[DirectShareInput]
    common_shares: list[CommonShareInput]


class ExpenseCreate(APIModel):
    draft_id: int | None = None
    payer_mode: ExpensePayerMode = ExpensePayerMode.SINGLE
    payer_member_id: int | None = None
    payers: list[ExpenseParticipantAmountInput] | None = None
    note: str | None = None
    expense_date: datetime
    source_type: ExpenseSourceType = ExpenseSourceType.MANUAL
    attachment_id: int | None = None
    receipt_parse_job_id: int | None = None
    shares: list[ExpenseParticipantAmountInput]
    allocation_input: AllocationInputSnapshot | None = None


class ExpenseUpdate(APIModel):
    draft_id: int | None = None
    payer_mode: ExpensePayerMode | None = None
    payer_member_id: int | None = None
    payers: list[ExpenseParticipantAmountInput] | None = None
    note: str | None = None
    expense_date: datetime | None = None
    source_type: ExpenseSourceType | None = None
    attachment_id: int | None = None
    receipt_parse_job_id: int | None = None
    shares: list[ExpenseParticipantAmountInput] | None = None
    allocation_input: AllocationInputSnapshot | None = None


class ExpenseParticipantAmountRead(APIModel):
    id: int
    member_id: int
    amount_cents: int


class ExpenseRead(APIModel):
    id: int
    ledger_id: int
    payer_mode: ExpensePayerMode
    payer_member_id: int
    payers: list[ExpenseParticipantAmountRead]
    note: str | None = None
    expense_date: datetime
    total_amount_cents: int
    currency: str
    source_type: ExpenseSourceType
    attachment_id: int | None = None
    receipt_parse_job_id: int | None = None
    created_by_user_id: int
    updated_by_user_id: int
    created_at: datetime
    updated_at: datetime
    shares: list[ExpenseParticipantAmountRead]
    allocation_input: AllocationInputSnapshot | None = None
    is_locked: bool


class ExpensePageRead(APIModel):
    items: list[ExpenseRead]
    offset: int
    limit: int
    has_more: bool
    next_offset: int | None
