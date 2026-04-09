from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.security import utcnow
from backend.app.models.enums import AccessRole, SettlementCycle, SettlementMode
from backend.app.models.expense import Expense, ExpensePayer, ExpenseShare
from backend.app.models.ledger import Ledger, LedgerMember, LedgerUserAccess, LedgerUserPreference
from backend.app.models.settlement import SettlementBatch, SettlementTransfer
from backend.app.models.user import User
from backend.app.schemas.ledger import (
    LedgerAccessUpdate,
    LedgerCreate,
    LedgerMemberCreate,
    LedgerMemberUpdate,
    LedgerPreferenceUpdate,
    LedgerUpdate,
)
from backend.app.services.access_service import get_ledger, get_ledger_role
from backend.app.services.file_service import delete_storage_file


def _validate_settlement_config(settlement_mode: SettlementMode, settlement_cycle: SettlementCycle, settlement_day: int | None) -> None:
    if settlement_mode == SettlementMode.MANUAL:
        return
    if settlement_cycle not in {SettlementCycle.WEEKLY, SettlementCycle.MONTHLY}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Scheduled ledgers must use weekly or monthly cycles in V1.")
    if settlement_day is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Scheduled ledgers require settlement_day.")
    if settlement_cycle == SettlementCycle.WEEKLY and settlement_day not in range(1, 8):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Weekly settlement_day must be between 1 and 7.")
    if settlement_cycle == SettlementCycle.MONTHLY and settlement_day not in range(1, 29):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Monthly settlement_day must be between 1 and 28.")


def _sync_visible_users(db: Session, ledger: Ledger, creator_id: int, assignments: list[dict[str, object]]) -> None:
    now = utcnow()
    by_user_id = {int(item["user_id"]): item for item in assignments}
    by_user_id.setdefault(creator_id, {"user_id": creator_id, "access_role": AccessRole.MANAGER})
    valid_user_ids = {user.id for user in db.scalars(select(User).where(User.id.in_(list(by_user_id.keys()))))}
    missing_user_ids = sorted(set(by_user_id) - valid_user_ids)
    if missing_user_ids:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unknown users in visible_users: {missing_user_ids}",
        )
    existing = {item.user_id: item for item in ledger.accesses}
    for user_id, assignment in by_user_id.items():
        access_role = assignment["access_role"]
        if user_id in existing:
            existing[user_id].access_role = access_role
            existing[user_id].updated_at = now
        else:
            db.add(
                LedgerUserAccess(
                    ledger_id=ledger.id,
                    user_id=user_id,
                    access_role=access_role,
                    created_at=now,
                    updated_at=now,
                )
            )
    for user_id, access in existing.items():
        if user_id not in by_user_id:
            db.delete(access)


def _validate_access_update_permissions(
    db: Session,
    ledger: Ledger,
    actor: User,
    assignments: list[dict[str, object]],
) -> None:
    actor_role = get_ledger_role(db, actor, ledger.id)
    if actor_role != AccessRole.MANAGER:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient ledger permissions.")

    if ledger.created_by_user_id == actor.id:
        return

    existing_access_by_user_id = {access.user_id: access.access_role for access in ledger.accesses}
    next_access_by_user_id = {int(item["user_id"]): item["access_role"] for item in assignments}

    actor_existing_role = existing_access_by_user_id.get(actor.id)
    if actor_existing_role is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ledger access denied.")

    if next_access_by_user_id.get(actor.id) != actor_existing_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Managers cannot edit their own ledger access.",
        )

    for user_id, existing_role in existing_access_by_user_id.items():
        if existing_role == AccessRole.MANAGER and next_access_by_user_id.get(user_id) != AccessRole.MANAGER:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Managers cannot edit other manager users.",
            )

    for user_id, next_role in next_access_by_user_id.items():
        existing_role = existing_access_by_user_id.get(user_id)
        if next_role == AccessRole.MANAGER and existing_role != AccessRole.MANAGER:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the ledger owner can assign manager access.",
            )


def _preference_for_user(ledger: Ledger, user_id: int) -> LedgerUserPreference | None:
    return next((item for item in ledger.preferences if item.user_id == user_id), None)


def _ledger_sort_key(ledger: Ledger, user_id: int) -> tuple[object, ...]:
    preference = _preference_for_user(ledger, user_id)
    is_archived = preference.is_archived if preference else False
    is_pinned = preference.is_pinned if preference and not is_archived else False
    pinned_at = preference.pinned_at.timestamp() if preference and preference.pinned_at else 0.0
    if is_archived:
        return (1, ledger.name.lower(), ledger.id)
    return (0, 0 if is_pinned else 1, -pinned_at, ledger.name.lower(), ledger.id)


def list_ledgers(db: Session, user: User) -> list[Ledger]:
    statement = (
        select(Ledger)
        .join(LedgerUserAccess, LedgerUserAccess.ledger_id == Ledger.id)
        .where(LedgerUserAccess.user_id == user.id)
        .options(selectinload(Ledger.accesses), selectinload(Ledger.preferences))
        .order_by(Ledger.name)
    )
    ledgers = list(db.scalars(statement).unique())
    ledgers.sort(key=lambda ledger: _ledger_sort_key(ledger, user.id))
    return ledgers


def get_ledger_detail(db: Session, ledger_id: int) -> Ledger:
    ledger = db.scalar(
        select(Ledger)
        .options(selectinload(Ledger.accesses), selectinload(Ledger.preferences))
        .where(Ledger.id == ledger_id)
    )
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger not found.")
    return ledger


def create_ledger(db: Session, user: User, payload: LedgerCreate) -> Ledger:
    _validate_settlement_config(payload.settlement_mode, payload.settlement_cycle, payload.settlement_day)
    now = utcnow()
    ledger = Ledger(
        name=payload.name.strip(),
        currency=payload.currency.upper(),
        settlement_mode=payload.settlement_mode,
        settlement_cycle=payload.settlement_cycle,
        settlement_day=payload.settlement_day,
        draft_auto_cleanup_enabled=payload.draft_auto_cleanup_enabled,
        draft_expiry_hours=payload.draft_expiry_hours,
        created_by_user_id=user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(ledger)
    db.flush()
    _sync_visible_users(db, ledger, user.id, [item.model_dump() for item in payload.visible_users])
    db.commit()
    return get_ledger_detail(db, ledger.id)


def update_ledger(db: Session, ledger_id: int, payload: LedgerUpdate) -> Ledger:
    ledger = get_ledger(db, ledger_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        if field == "currency" and value is not None:
            value = value.upper()
        setattr(ledger, field, value)
    _validate_settlement_config(ledger.settlement_mode, ledger.settlement_cycle, ledger.settlement_day)
    ledger.updated_at = utcnow()
    db.commit()
    return get_ledger_detail(db, ledger_id)


def update_ledger_access(db: Session, ledger_id: int, actor: User, payload: LedgerAccessUpdate) -> Ledger:
    ledger = get_ledger_detail(db, ledger_id)
    assignments = [item.model_dump() for item in payload.visible_users]
    _validate_access_update_permissions(db, ledger, actor, assignments)
    _sync_visible_users(db, ledger, ledger.created_by_user_id, assignments)
    ledger.updated_at = utcnow()
    db.commit()
    return get_ledger_detail(db, ledger_id)


def delete_ledger(db: Session, ledger_id: int) -> None:
    ledger = db.scalar(
        select(Ledger)
        .options(selectinload(Ledger.attachments))
        .where(Ledger.id == ledger_id)
    )
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger not found.")

    attachment_paths = [attachment.file_path for attachment in ledger.attachments]
    db.delete(ledger)
    db.commit()
    for relative_path in attachment_paths:
        delete_storage_file(relative_path)


def update_ledger_preference(db: Session, ledger_id: int, actor: User, payload: LedgerPreferenceUpdate) -> Ledger:
    ledger = get_ledger_detail(db, ledger_id)
    now = utcnow()
    preference = _preference_for_user(ledger, actor.id)

    if payload.is_pinned is not None:
        should_pin = payload.is_pinned
        if preference is None and should_pin:
            preference = LedgerUserPreference(
                ledger_id=ledger_id,
                user_id=actor.id,
                is_pinned=True,
                pinned_at=now,
                is_archived=False,
                created_at=now,
                updated_at=now,
            )
            db.add(preference)
            ledger.preferences.append(preference)
        elif preference is not None:
            if should_pin and not preference.is_pinned:
                preference.pinned_at = now
            if not should_pin:
                preference.pinned_at = None
            preference.is_pinned = should_pin
            preference.updated_at = now

    if payload.is_archived is not None:
        should_archive = payload.is_archived
        if preference is None and should_archive:
            preference = LedgerUserPreference(
                ledger_id=ledger_id,
                user_id=actor.id,
                is_pinned=False,
                pinned_at=None,
                is_archived=True,
                created_at=now,
                updated_at=now,
            )
            db.add(preference)
            ledger.preferences.append(preference)
        elif preference is not None:
            preference.is_archived = should_archive
            preference.updated_at = now

    if preference is not None and not preference.is_pinned and not preference.is_archived:
        db.delete(preference)

    db.commit()
    return get_ledger_detail(db, ledger_id)


def list_ledger_members(db: Session, ledger_id: int) -> list[LedgerMember]:
    return list(db.scalars(select(LedgerMember).where(LedgerMember.ledger_id == ledger_id).order_by(LedgerMember.name)))


def create_ledger_member(db: Session, ledger_id: int, payload: LedgerMemberCreate) -> LedgerMember:
    get_ledger(db, ledger_id)
    now = utcnow()
    member = LedgerMember(
        ledger_id=ledger_id,
        name=payload.name.strip(),
        linked_user_id=payload.linked_user_id,
        is_active=payload.is_active,
        created_at=now,
        updated_at=now,
    )
    db.add(member)
    db.commit()
    db.refresh(member)
    return member


def update_ledger_member(db: Session, ledger_id: int, member_id: int, payload: LedgerMemberUpdate) -> LedgerMember:
    member = db.get(LedgerMember, member_id)
    if not member or member.ledger_id != ledger_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger member not found.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(member, field, value)
    member.updated_at = utcnow()
    db.commit()
    db.refresh(member)
    return member


def delete_ledger_member(db: Session, ledger_id: int, member_id: int) -> None:
    member = db.get(LedgerMember, member_id)
    if not member or member.ledger_id != ledger_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger member not found.")

    related_expense_id = db.scalar(
        select(Expense.id)
        .outerjoin(ExpensePayer, ExpensePayer.expense_id == Expense.id)
        .outerjoin(ExpenseShare, ExpenseShare.expense_id == Expense.id)
        .where(
            Expense.ledger_id == ledger_id,
            or_(
                Expense.payer_member_id == member_id,
                ExpensePayer.member_id == member_id,
                ExpenseShare.member_id == member_id,
            ),
        )
        .limit(1)
    )
    if related_expense_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="该成员已有相关账目，无法删除。",
        )

    related_transfer_id = db.scalar(
        select(SettlementTransfer.id)
        .join(SettlementTransfer.batch)
        .where(
            SettlementBatch.ledger_id == ledger_id,
            or_(
                SettlementTransfer.from_member_id == member_id,
                SettlementTransfer.to_member_id == member_id,
            ),
        )
        .limit(1)
    )
    if related_transfer_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="该成员已有相关结算记录，无法删除。",
        )

    db.delete(member)
    db.commit()


def role_for_user_in_ledger(db: Session, user: User, ledger: Ledger) -> AccessRole:
    return get_ledger_role(db, user, ledger.id)
