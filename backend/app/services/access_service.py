from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.models.enums import AccessRole
from backend.app.models.ledger import Ledger, LedgerUserAccess
from backend.app.models.user import User

ROLE_ORDER = {
    AccessRole.VIEWER: 1,
    AccessRole.EDITOR: 2,
    AccessRole.MANAGER: 3,
}


def get_ledger(db: Session, ledger_id: int) -> Ledger:
    ledger = db.get(Ledger, ledger_id)
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger not found.")
    return ledger


def get_ledger_role(db: Session, user: User, ledger_id: int) -> AccessRole:
    access = db.scalar(
        select(LedgerUserAccess).where(
            LedgerUserAccess.ledger_id == ledger_id,
            LedgerUserAccess.user_id == user.id,
        )
    )
    if not access:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ledger access denied.")
    return access.access_role


def require_ledger_role(db: Session, user: User, ledger_id: int, minimum_role: AccessRole) -> AccessRole:
    get_ledger(db, ledger_id)
    actual_role = get_ledger_role(db, user, ledger_id)
    if ROLE_ORDER[actual_role] < ROLE_ORDER[minimum_role]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient ledger permissions.")
    return actual_role


def require_ledger_owner(db: Session, user: User, ledger_id: int) -> Ledger:
    ledger = get_ledger(db, ledger_id)
    if ledger.created_by_user_id != user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the ledger owner can delete this ledger.")
    return ledger
