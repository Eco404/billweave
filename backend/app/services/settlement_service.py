from datetime import date, timedelta

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import utcnow
from backend.app.models.enums import SettlementBatchStatus, SettlementCycle, SettlementMode, TransferStatus
from backend.app.models.expense import Expense
from backend.app.models.ledger import Ledger
from backend.app.models.settlement import SettlementBatch, SettlementBatchExpense, SettlementTransfer
from backend.app.schemas.settlement import SettlementConfirmRequest
from backend.app.services.expense_service import build_scope_hash, list_available_expenses, preview_from_expenses
from backend.app.utils.dates import current_date


def _resolve_preview_expenses(
    db: Session,
    ledger_id: int,
    selected_expense_ids: list[int] | None,
    *,
    stale_as_conflict: bool = False,
) -> list[Expense]:
    available_expenses = list_available_expenses(db, ledger_id)
    if selected_expense_ids is None:
        return available_expenses

    available_by_id = {expense.id: expense for expense in available_expenses}
    missing_ids = [expense_id for expense_id in selected_expense_ids if expense_id not in available_by_id]
    if missing_ids:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT if stale_as_conflict else status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Selected expenses are unavailable for settlement: {missing_ids}",
        )
    return [available_by_id[expense_id] for expense_id in selected_expense_ids]


def preview_settlement(db: Session, ledger_id: int, selected_expense_ids: list[int] | None = None) -> dict[str, object]:
    expenses = _resolve_preview_expenses(db, ledger_id, selected_expense_ids)
    return preview_from_expenses(db, ledger_id, expenses)


def _populate_batch(batch: SettlementBatch, expenses: list[Expense], transfers: list[dict[str, int]]) -> None:
    batch.expenses.clear()
    batch.transfers.clear()
    now = utcnow()
    for expense in expenses:
        batch.expenses.append(SettlementBatchExpense(expense_id=expense.id))
    for transfer in transfers:
        batch.transfers.append(
            SettlementTransfer(
                from_member_id=transfer["from_member_id"],
                to_member_id=transfer["to_member_id"],
                amount_cents=transfer["amount_cents"],
                status=TransferStatus.PENDING,
                created_at=now,
            )
        )


def _load_batch_expenses(db: Session, ledger_id: int, batch_id: int) -> tuple[SettlementBatch, list[Expense]]:
    batch = db.scalar(
        select(SettlementBatch)
        .options(selectinload(SettlementBatch.expenses), selectinload(SettlementBatch.transfers))
        .where(SettlementBatch.id == batch_id, SettlementBatch.ledger_id == ledger_id)
    )
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Settlement batch not found.")
    expense_ids = [link.expense_id for link in batch.expenses]
    if not expense_ids:
        return batch, []
    expenses = list(
        db.scalars(
            select(Expense)
            .options(selectinload(Expense.payers), selectinload(Expense.shares))
            .where(Expense.ledger_id == ledger_id, Expense.id.in_(expense_ids))
            .order_by(Expense.expense_date.asc(), Expense.id.asc())
        )
    )
    expense_by_id = {expense.id: expense for expense in expenses}
    ordered_expenses = [expense_by_id[expense_id] for expense_id in expense_ids if expense_id in expense_by_id]
    return batch, ordered_expenses


def confirm_settlement(db: Session, ledger_id: int, created_by_user_id: int, payload: SettlementConfirmRequest) -> SettlementBatch:
    if payload.draft_batch_id is not None:
        batch = db.scalar(
            select(SettlementBatch)
            .options(selectinload(SettlementBatch.expenses), selectinload(SettlementBatch.transfers))
            .where(
                SettlementBatch.id == payload.draft_batch_id,
                SettlementBatch.ledger_id == ledger_id,
                SettlementBatch.status == SettlementBatchStatus.DRAFT,
            )
        )
        if not batch:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft batch not found.")
        expenses = [
            db.scalar(
                select(Expense)
                .options(selectinload(Expense.payers), selectinload(Expense.shares))
                .where(Expense.id == link.expense_id)
            )
            for link in batch.expenses
        ]
        expenses = [expense for expense in expenses if expense is not None]
        if not expenses:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Draft batch has no expenses to confirm.")
        computed_scope_hash = build_scope_hash(expenses)
        if computed_scope_hash != payload.scope_hash:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Settlement preview is stale.")
        preview = preview_from_expenses(db, ledger_id, expenses)
        _populate_batch(batch, expenses, preview["transfers"])
        batch.status = SettlementBatchStatus.CONFIRMED
        batch.scope_hash = computed_scope_hash
        batch.confirmed_at = utcnow()
        batch.created_by_user_id = batch.created_by_user_id or created_by_user_id
        batch.note = payload.note
        db.commit()
        return get_settlement_batch(db, ledger_id, batch.id)

    expenses = _resolve_preview_expenses(db, ledger_id, payload.expense_ids, stale_as_conflict=True)
    if not expenses:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="No unsettled expenses available for settlement.")
    computed_scope_hash = build_scope_hash(expenses)
    if computed_scope_hash != payload.scope_hash:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Settlement preview is stale.")
    preview = preview_from_expenses(db, ledger_id, expenses)
    now = utcnow()
    batch = SettlementBatch(
        ledger_id=ledger_id,
        mode=payload.mode,
        status=SettlementBatchStatus.CONFIRMED,
        scope_hash=computed_scope_hash,
        created_by_user_id=created_by_user_id,
        created_at=now,
        confirmed_at=now,
        note=payload.note,
    )
    db.add(batch)
    db.flush()
    _populate_batch(batch, expenses, preview["transfers"])
    db.commit()
    return get_settlement_batch(db, ledger_id, batch.id)


def list_settlement_batches(db: Session, ledger_id: int) -> list[SettlementBatch]:
    return list(
        db.scalars(
            select(SettlementBatch)
            .options(selectinload(SettlementBatch.expenses), selectinload(SettlementBatch.transfers))
            .where(SettlementBatch.ledger_id == ledger_id)
            .order_by(SettlementBatch.created_at.desc())
        )
    )


def get_settlement_batch(db: Session, ledger_id: int, batch_id: int) -> SettlementBatch:
    batch = db.scalar(
        select(SettlementBatch)
        .options(selectinload(SettlementBatch.expenses), selectinload(SettlementBatch.transfers))
        .where(SettlementBatch.id == batch_id, SettlementBatch.ledger_id == ledger_id)
    )
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Settlement batch not found.")
    return batch


def preview_settlement_batch_detail(db: Session, ledger_id: int, batch_id: int) -> dict[str, object]:
    batch, expenses = _load_batch_expenses(db, ledger_id, batch_id)
    del batch
    return preview_from_expenses(db, ledger_id, expenses)


def cancel_settlement_batch(db: Session, ledger_id: int, batch_id: int) -> SettlementBatch:
    batch = get_settlement_batch(db, ledger_id, batch_id)
    if batch.status == SettlementBatchStatus.CANCELLED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Settlement batch is already cancelled.")
    batch.status = SettlementBatchStatus.CANCELLED
    db.commit()
    return get_settlement_batch(db, ledger_id, batch_id)


def _is_due(ledger: Ledger, today: date) -> bool:
    if ledger.settlement_mode != SettlementMode.SCHEDULED:
        return False
    if ledger.settlement_cycle == SettlementCycle.WEEKLY:
        return ledger.settlement_day == today.isoweekday()
    if ledger.settlement_cycle == SettlementCycle.MONTHLY:
        return ledger.settlement_day == today.day
    return False


def _determine_period_start(db: Session, ledger_id: int) -> date | None:
    latest = db.scalar(
        select(func.max(SettlementBatch.period_end)).where(
            SettlementBatch.ledger_id == ledger_id,
            SettlementBatch.status.in_([SettlementBatchStatus.DRAFT, SettlementBatchStatus.CONFIRMED]),
        )
    )
    return latest + timedelta(days=1) if latest else None


def generate_due_draft_batches(db: Session, today: date | None = None) -> int:
    today = today or current_date()
    ledgers = list(db.scalars(select(Ledger).where(Ledger.settlement_mode == SettlementMode.SCHEDULED)))
    created = 0
    for ledger in ledgers:
        if not _is_due(ledger, today):
            continue
        existing = db.scalar(
            select(SettlementBatch).where(
                SettlementBatch.ledger_id == ledger.id,
                SettlementBatch.period_end == today,
                SettlementBatch.status.in_([SettlementBatchStatus.DRAFT, SettlementBatchStatus.CONFIRMED]),
            )
        )
        if existing:
            continue
        expenses = list_available_expenses(db, ledger.id)
        period_start = _determine_period_start(db, ledger.id)
        if period_start is not None:
            expenses = [expense for expense in expenses if expense.expense_date.date() >= period_start]
        expenses = [expense for expense in expenses if expense.expense_date.date() <= today]
        if not expenses:
            continue
        preview = preview_from_expenses(db, ledger.id, expenses)
        batch = SettlementBatch(
            ledger_id=ledger.id,
            mode=SettlementMode.SCHEDULED,
            period_start=period_start,
            period_end=today,
            status=SettlementBatchStatus.DRAFT,
            scope_hash=preview["scope_hash"],
            created_by_user_id=None,
            created_at=utcnow(),
            note="Auto-generated scheduled settlement draft.",
        )
        db.add(batch)
        db.flush()
        _populate_batch(batch, expenses, preview["transfers"])
        db.commit()
        created += 1
    return created
