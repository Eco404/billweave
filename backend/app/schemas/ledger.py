from datetime import datetime

from pydantic import Field

from backend.app.models.enums import AccessRole, SettlementCycle, SettlementMode
from backend.app.schemas.common import APIModel


class LedgerAccessAssignment(APIModel):
    user_id: int
    access_role: AccessRole


class LedgerCreate(APIModel):
    name: str
    currency: str = "CNY"
    settlement_mode: SettlementMode = SettlementMode.MANUAL
    settlement_cycle: SettlementCycle = SettlementCycle.MANUAL
    settlement_day: int | None = None
    draft_auto_cleanup_enabled: bool = True
    draft_expiry_hours: int = Field(default=24, ge=1, le=24 * 30)
    visible_users: list[LedgerAccessAssignment]


class LedgerUpdate(APIModel):
    name: str | None = None
    currency: str | None = None
    settlement_mode: SettlementMode | None = None
    settlement_cycle: SettlementCycle | None = None
    settlement_day: int | None = None
    draft_auto_cleanup_enabled: bool | None = None
    draft_expiry_hours: int | None = Field(default=None, ge=1, le=24 * 30)


class LedgerAccessUpdate(APIModel):
    visible_users: list[LedgerAccessAssignment]


class LedgerPreferenceUpdate(APIModel):
    is_pinned: bool | None = None
    is_archived: bool | None = None


class LedgerRead(APIModel):
    id: int
    name: str
    currency: str
    settlement_mode: SettlementMode
    settlement_cycle: SettlementCycle
    settlement_day: int | None = None
    draft_auto_cleanup_enabled: bool
    draft_expiry_hours: int
    created_by_user_id: int
    created_at: datetime
    updated_at: datetime
    current_user_role: AccessRole
    is_pinned: bool = False
    is_archived: bool = False
    visible_users: list[LedgerAccessAssignment]


class LedgerMemberCreate(APIModel):
    name: str
    linked_user_id: int | None = None
    is_active: bool = True


class LedgerMemberUpdate(APIModel):
    name: str | None = None
    linked_user_id: int | None = None
    is_active: bool | None = None


class LedgerMemberRead(APIModel):
    id: int
    ledger_id: int
    name: str
    linked_user_id: int | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class LedgerBalanceRow(APIModel):
    member_id: int
    member_name: str
    paid_total_cents: int
    owed_total_cents: int
    balance_cents: int
