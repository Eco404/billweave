import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import utcnow
from backend.app.models.attachment import Attachment, ReceiptParseJob
from backend.app.models.enums import AccessRole, ExpensePayerMode, SettlementBatchStatus
from backend.app.models.expense import Expense, ExpensePayer, ExpenseShare
from backend.app.models.ledger import Ledger, LedgerMember
from backend.app.models.settlement import SettlementBatch, SettlementBatchExpense
from backend.app.schemas.expense import ExpenseCreate, ExpenseParticipantAmountInput, ExpenseUpdate
from backend.app.services.expense_draft_service import delete_expense_draft_if_exists
from backend.app.services.receipt_service import delete_attachment
from backend.app.utils.money import combine_member_totals, greedy_match_transfers


@dataclass
class ResolvedExpensePayload:
    ledger: Ledger
    payer_mode: ExpensePayerMode
    payer_member_id: int
    payers: list[ExpenseParticipantAmountInput]
    total_amount_cents: int
    attachment_id: int | None


@dataclass
class ExpensePageResult:
    items: list[Expense]
    offset: int
    limit: int
    has_more: bool

    @property
    def next_offset(self) -> int | None:
        if not self.has_more:
            return None
        return self.offset + len(self.items)


def is_expense_locked(db: Session, expense_id: int) -> bool:
    statement = (
        select(SettlementBatchExpense)
        .join(SettlementBatch, SettlementBatch.id == SettlementBatchExpense.batch_id)
        .where(
            SettlementBatchExpense.expense_id == expense_id,
            SettlementBatch.status == SettlementBatchStatus.CONFIRMED,
        )
    )
    return db.scalar(statement) is not None


def _as_utc(dt: datetime) -> datetime:
    return dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _sum_amounts(rows: list[ExpenseParticipantAmountInput]) -> int:
    return sum(item.amount_cents for item in rows)


def _current_payers(expense: Expense) -> list[ExpenseParticipantAmountInput]:
    return [
        ExpenseParticipantAmountInput(member_id=payer.member_id, amount_cents=payer.amount_cents)
        for payer in expense.payers
    ]


def _current_attachment_id(expense: Expense | None) -> int | None:
    if expense is None:
        return None
    return next((attachment.id for attachment in expense.attachment_links), None)


def _normalize_payers(
    payload: ExpenseCreate | ExpenseUpdate,
    *,
    payer_mode: ExpensePayerMode,
    total_amount_cents: int,
    payer_member_id: int | None,
    current_expense: Expense | None,
) -> list[ExpenseParticipantAmountInput]:
    if payload.payers is not None:
        return payload.payers

    if payer_mode == ExpensePayerMode.SINGLE:
        if payer_member_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Single-payer expenses require a payer member.",
            )
        return [ExpenseParticipantAmountInput(member_id=payer_member_id, amount_cents=total_amount_cents)]

    if current_expense is not None:
        return _current_payers(current_expense)

    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail="Multi-payer expenses require payer entries.",
    )


def _resolve_payer_member_id(
    payload: ExpenseCreate | ExpenseUpdate,
    payers: list[ExpenseParticipantAmountInput],
    current_expense: Expense | None,
) -> int | None:
    if payload.payer_member_id is not None:
        return payload.payer_member_id

    if payers:
        non_zero_payer = next((payer for payer in payers if payer.amount_cents != 0), None)
        return (non_zero_payer or payers[0]).member_id

    if current_expense is not None:
        return current_expense.payer_member_id

    return None


def _validate_expense_payload(
    db: Session,
    ledger_id: int,
    payload: ExpenseCreate | ExpenseUpdate,
    *,
    current_expense: Expense | None = None,
) -> ResolvedExpensePayload:
    ledger = db.get(Ledger, ledger_id)
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger not found.")

    current_total = current_expense.total_amount_cents if current_expense is not None else None
    share_total = _sum_amounts(payload.shares) if payload.shares is not None else current_total
    if share_total is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Expense shares are required.")

    payer_mode = payload.payer_mode or (current_expense.payer_mode if current_expense is not None else ExpensePayerMode.SINGLE)
    provisional_payers = (
        payload.payers if payload.payers is not None else _current_payers(current_expense) if current_expense is not None else []
    )
    payer_member_id = _resolve_payer_member_id(payload, provisional_payers, current_expense)
    payers = _normalize_payers(
        payload,
        payer_mode=payer_mode,
        total_amount_cents=share_total,
        payer_member_id=payer_member_id,
        current_expense=current_expense,
    )
    payer_total = _sum_amounts(payers)

    if payer_total != share_total:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Expense payer totals must match the share totals.",
        )

    if payer_member_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Expense payer member is required.",
        )

    primary_payer = db.get(LedgerMember, payer_member_id)
    if not primary_payer or primary_payer.ledger_id != ledger_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Payer member must belong to the same ledger.",
        )

    if payload.receipt_parse_job_id is not None:
        parse_job = db.get(ReceiptParseJob, payload.receipt_parse_job_id)
        if not parse_job or parse_job.ledger_id != ledger_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="票据解析任务不属于当前账本。",
            )
    else:
        parse_job = None

    attachment_id = _current_attachment_id(current_expense)
    if "attachment_id" in payload.model_fields_set:
        attachment_id = payload.attachment_id
    elif parse_job is not None:
        attachment_id = parse_job.attachment_id

    if attachment_id is not None:
        attachment = db.get(Attachment, attachment_id)
        if not attachment or attachment.ledger_id != ledger_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Attachment must belong to the same ledger.",
            )
        current_expense_id = current_expense.id if current_expense is not None else None
        if attachment.expense_id not in (None, current_expense_id):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Attachment is already bound to another expense.",
            )
        if parse_job is not None and parse_job.attachment_id != attachment_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="票据解析结果与当前选择的票据不匹配。",
            )

    for payer in payers:
        payer_member = db.get(LedgerMember, payer.member_id)
        if not payer_member or payer_member.ledger_id != ledger_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Expense payer member must belong to the same ledger.",
            )

    if payload.shares is not None:
        for share in payload.shares:
            if share.amount_cents == 0:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Expense shares must not be zero.",
                )
            member = db.get(LedgerMember, share.member_id)
            if not member or member.ledger_id != ledger_id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Expense share member must belong to the same ledger.",
                )

    return ResolvedExpensePayload(
        ledger=ledger,
        payer_mode=payer_mode,
        payer_member_id=payer_member_id,
        payers=payers,
        total_amount_cents=share_total,
        attachment_id=attachment_id,
    )


def _bind_receipt_attachment(
    db: Session,
    expense: Expense,
    attachment_id: int | None,
    *,
    previous_attachment_id: int | None = None,
) -> None:
    if previous_attachment_id and previous_attachment_id != attachment_id:
        previous_attachment = db.get(Attachment, previous_attachment_id)
        if previous_attachment and previous_attachment.expense_id == expense.id:
            previous_attachment.expense_id = None

    if attachment_id is None:
        return

    attachment = db.get(Attachment, attachment_id)
    if attachment:
        attachment.expense_id = expense.id


def assert_expense_write_permission(
    db: Session,
    ledger_id: int,
    expense_id: int,
    *,
    actor_user_id: int,
    actor_role: AccessRole,
) -> None:
    if actor_role != AccessRole.EDITOR:
        return

    created_by_user_id = db.scalar(
        select(Expense.created_by_user_id).where(Expense.id == expense_id, Expense.ledger_id == ledger_id)
    )
    if created_by_user_id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")
    if created_by_user_id != actor_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Editors can only edit or delete expenses they created.",
        )


def create_expense(db: Session, ledger_id: int, created_by_user_id: int, payload: ExpenseCreate) -> Expense:
    resolved = _validate_expense_payload(db, ledger_id, payload)
    now = utcnow()
    expense_date = _as_utc(payload.expense_date)
    expense = Expense(
        ledger_id=ledger_id,
        payer_member_id=resolved.payer_member_id,
        payer_mode=resolved.payer_mode,
        merchant_name=None,
        note=payload.note,
        expense_date=expense_date,
        total_amount_cents=resolved.total_amount_cents,
        currency=resolved.ledger.currency,
        source_type=payload.source_type,
        receipt_parse_job_id=payload.receipt_parse_job_id,
        allocation_input_json=payload.allocation_input.model_dump() if payload.allocation_input else None,
        created_by_user_id=created_by_user_id,
        updated_by_user_id=created_by_user_id,
        created_at=now,
        updated_at=now,
    )
    db.add(expense)
    db.flush()
    for payer in resolved.payers:
        db.add(
            ExpensePayer(
                expense_id=expense.id,
                member_id=payer.member_id,
                amount_cents=payer.amount_cents,
                created_at=now,
                updated_at=now,
            )
        )
    for share in payload.shares:
        db.add(
            ExpenseShare(
                expense_id=expense.id,
                member_id=share.member_id,
                amount_cents=share.amount_cents,
                created_at=now,
                updated_at=now,
            )
        )
    _bind_receipt_attachment(db, expense, resolved.attachment_id)
    db.commit()
    delete_expense_draft_if_exists(db, ledger_id, payload.draft_id)
    return get_expense(db, ledger_id, expense.id)


def update_expense(db: Session, ledger_id: int, expense_id: int, updated_by_user_id: int, payload: ExpenseUpdate) -> Expense:
    expense = db.scalar(
        select(Expense)
        .options(selectinload(Expense.payers), selectinload(Expense.shares), selectinload(Expense.attachment_links))
        .where(Expense.id == expense_id, Expense.ledger_id == ledger_id)
    )
    if not expense:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")
    if is_expense_locked(db, expense_id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Settled expenses are locked.")

    previous_attachment_id = _current_attachment_id(expense)
    resolved = _validate_expense_payload(db, ledger_id, payload, current_expense=expense)
    provided_fields = payload.model_fields_set

    expense.payer_member_id = resolved.payer_member_id
    expense.payer_mode = resolved.payer_mode
    if "note" in provided_fields:
        expense.note = payload.note
    if "expense_date" in provided_fields and payload.expense_date is not None:
        expense.expense_date = _as_utc(payload.expense_date)
    if "source_type" in provided_fields and payload.source_type is not None:
        expense.source_type = payload.source_type
    if "receipt_parse_job_id" in provided_fields:
        expense.receipt_parse_job_id = payload.receipt_parse_job_id
    expense.currency = resolved.ledger.currency
    expense.total_amount_cents = resolved.total_amount_cents
    if payload.allocation_input is not None:
        expense.allocation_input_json = payload.allocation_input.model_dump()
    expense.updated_by_user_id = updated_by_user_id
    expense.updated_at = utcnow()

    expense.payers.clear()
    payer_now = utcnow()
    for payer in resolved.payers:
        expense.payers.append(
            ExpensePayer(
                member_id=payer.member_id,
                amount_cents=payer.amount_cents,
                created_at=payer_now,
                updated_at=payer_now,
            )
        )

    if payload.shares is not None:
        expense.shares.clear()
        share_now = utcnow()
        for share in payload.shares:
            expense.shares.append(
                ExpenseShare(
                    member_id=share.member_id,
                    amount_cents=share.amount_cents,
                    created_at=share_now,
                    updated_at=share_now,
                )
            )

    _bind_receipt_attachment(
        db,
        expense,
        resolved.attachment_id,
        previous_attachment_id=previous_attachment_id,
    )
    db.commit()
    return get_expense(db, ledger_id, expense_id)


def delete_expense(db: Session, ledger_id: int, expense_id: int) -> None:
    expense = db.scalar(
        select(Expense)
        .options(selectinload(Expense.attachment_links))
        .where(Expense.id == expense_id, Expense.ledger_id == ledger_id)
    )
    if not expense:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")
    if is_expense_locked(db, expense_id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Settled expenses are locked.")
    attachment_ids = [attachment.id for attachment in expense.attachment_links]
    expense.receipt_parse_job_id = None
    db.flush()
    for attachment_id in attachment_ids:
        delete_attachment(db, ledger_id, attachment_id)
    expense = db.scalar(select(Expense).where(Expense.id == expense_id, Expense.ledger_id == ledger_id))
    if not expense:
        return
    db.delete(expense)
    db.commit()


def get_expense(db: Session, ledger_id: int, expense_id: int) -> Expense:
    expense = db.scalar(
        select(Expense)
        .options(selectinload(Expense.payers), selectinload(Expense.shares), selectinload(Expense.attachment_links))
        .where(Expense.id == expense_id, Expense.ledger_id == ledger_id)
    )
    if not expense:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Expense not found.")
    return expense


def list_expenses(db: Session, ledger_id: int) -> list[Expense]:
    statement = (
        select(Expense)
        .options(selectinload(Expense.payers), selectinload(Expense.shares), selectinload(Expense.attachment_links))
        .where(Expense.ledger_id == ledger_id)
        .order_by(Expense.expense_date.desc(), Expense.id.desc())
    )
    return list(db.scalars(statement))


def list_expenses_page(
    db: Session,
    ledger_id: int,
    *,
    offset: int = 0,
    limit: int = 100,
    keyword: str | None = None,
    payer_member_id: int | None = None,
    consumer_member_id: int | None = None,
    lock_state: str = "all",
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> ExpensePageResult:
    normalized_limit = min(max(limit, 1), 200)
    normalized_offset = max(offset, 0)
    filters = [Expense.ledger_id == ledger_id]

    settled_exists = exists(
        select(1)
        .select_from(SettlementBatchExpense)
        .join(SettlementBatch, SettlementBatch.id == SettlementBatchExpense.batch_id)
        .where(
            SettlementBatchExpense.expense_id == Expense.id,
            SettlementBatch.status == SettlementBatchStatus.CONFIRMED,
        )
    )

    if payer_member_id is not None:
        payer_match = exists(
            select(1)
            .select_from(ExpensePayer)
            .where(
                ExpensePayer.expense_id == Expense.id,
                ExpensePayer.member_id == payer_member_id,
            )
        )
        filters.append(or_(Expense.payer_member_id == payer_member_id, payer_match))

    if consumer_member_id is not None:
        consumer_match = exists(
            select(1)
            .select_from(ExpenseShare)
            .where(
                ExpenseShare.expense_id == Expense.id,
                ExpenseShare.member_id == consumer_member_id,
            )
        )
        filters.append(consumer_match)

    if lock_state == "locked":
        filters.append(settled_exists)
    elif lock_state == "unlocked":
        filters.append(~settled_exists)

    if date_from is not None:
        filters.append(Expense.expense_date >= _as_utc(date_from))
    if date_to is not None:
        filters.append(Expense.expense_date <= _as_utc(date_to))

    if keyword:
        pattern = f"%{keyword.strip().lower()}%"
        payer_name_match = exists(
            select(1)
            .select_from(ExpensePayer)
            .join(LedgerMember, LedgerMember.id == ExpensePayer.member_id)
            .where(
                ExpensePayer.expense_id == Expense.id,
                func.lower(LedgerMember.name).like(pattern),
            )
        )
        share_name_match = exists(
            select(1)
            .select_from(ExpenseShare)
            .join(LedgerMember, LedgerMember.id == ExpenseShare.member_id)
            .where(
                ExpenseShare.expense_id == Expense.id,
                func.lower(LedgerMember.name).like(pattern),
            )
        )
        filters.append(
            or_(
                func.lower(func.coalesce(Expense.note, "")).like(pattern),
                payer_name_match,
                share_name_match,
            )
        )

    statement = (
        select(Expense)
        .options(selectinload(Expense.payers), selectinload(Expense.shares), selectinload(Expense.attachment_links))
        .where(*filters)
        .order_by(Expense.expense_date.desc(), Expense.id.desc())
        .offset(normalized_offset)
        .limit(normalized_limit + 1)
    )
    rows = list(db.scalars(statement))
    has_more = len(rows) > normalized_limit
    items = rows[:normalized_limit]
    return ExpensePageResult(items=items, offset=normalized_offset, limit=normalized_limit, has_more=has_more)


def list_available_expenses(db: Session, ledger_id: int) -> list[Expense]:
    reserved_ids = select(SettlementBatchExpense.expense_id).join(SettlementBatch).where(
        SettlementBatch.status.in_([SettlementBatchStatus.DRAFT, SettlementBatchStatus.CONFIRMED]),
        SettlementBatch.ledger_id == ledger_id,
    )
    statement = (
        select(Expense)
        .options(selectinload(Expense.payers), selectinload(Expense.shares), selectinload(Expense.attachment_links))
        .where(Expense.ledger_id == ledger_id, ~Expense.id.in_(reserved_ids))
        .order_by(Expense.expense_date.asc(), Expense.id.asc())
    )
    return list(db.scalars(statement))


def compute_balances_for_expenses(expenses: list[Expense], members: dict[int, LedgerMember]) -> list[dict[str, int | str]]:
    paid_pairs: list[tuple[int, int]] = []
    owed_pairs: list[tuple[int, int]] = []

    for expense in expenses:
        if expense.payers:
            for payer in expense.payers:
                paid_pairs.append((payer.member_id, payer.amount_cents))
        else:
            paid_pairs.append((expense.payer_member_id, expense.total_amount_cents))

        for share in expense.shares:
            owed_pairs.append((share.member_id, share.amount_cents))

    paid_rows = combine_member_totals(paid_pairs)
    owed_rows = combine_member_totals(owed_pairs)
    member_ids = sorted({*paid_rows.keys(), *owed_rows.keys()})
    balances: list[dict[str, int | str]] = []
    for member_id in member_ids:
        member = members[member_id]
        paid_total = paid_rows.get(member_id, 0)
        owed_total = owed_rows.get(member_id, 0)
        balances.append(
            {
                "member_id": member_id,
                "member_name": member.name,
                "paid_total_cents": paid_total,
                "owed_total_cents": owed_total,
                "balance_cents": paid_total - owed_total,
            }
        )
    return balances


def build_scope_hash(expenses: list[Expense]) -> str:
    payload = [
        {
            "id": expense.id,
            "updated_at": expense.updated_at.isoformat(),
            "payer_mode": expense.payer_mode.value if hasattr(expense.payer_mode, "value") else str(expense.payer_mode),
            "payers": sorted([(payer.member_id, payer.amount_cents) for payer in expense.payers]),
            "shares": sorted([(share.member_id, share.amount_cents) for share in expense.shares]),
        }
        for expense in expenses
    ]
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def preview_from_expenses(db: Session, ledger_id: int, expenses: list[Expense]) -> dict[str, object]:
    members = {
        member.id: member
        for member in db.scalars(select(LedgerMember).where(LedgerMember.ledger_id == ledger_id))
    }
    balances = compute_balances_for_expenses(expenses, members)
    transfers = greedy_match_transfers({int(item["member_id"]): int(item["balance_cents"]) for item in balances})
    return {
        "scope_hash": build_scope_hash(expenses),
        "expense_ids": [expense.id for expense in expenses],
        "balances": balances,
        "transfers": transfers,
    }
