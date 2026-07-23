from fastapi import APIRouter

from backend.app.api.deps import DBSession, SuperadminUser
from backend.app.schemas.system_maintenance import (
    ReceiptMaintenanceCleanupResult,
    ReceiptMaintenanceSettings,
)
from backend.app.services.system_maintenance_service import (
    cleanup_receipt_history,
    get_receipt_maintenance_settings,
    update_receipt_maintenance_settings,
)


router = APIRouter()


@router.get("/receipt", response_model=ReceiptMaintenanceSettings)
def get_receipt_settings(db: DBSession, current_user: SuperadminUser) -> ReceiptMaintenanceSettings:
    del current_user
    return get_receipt_maintenance_settings(db)


@router.put("/receipt", response_model=ReceiptMaintenanceSettings)
def put_receipt_settings(
    payload: ReceiptMaintenanceSettings,
    db: DBSession,
    current_user: SuperadminUser,
) -> ReceiptMaintenanceSettings:
    return update_receipt_maintenance_settings(db, current_user, payload)


@router.post("/receipt/cleanup", response_model=ReceiptMaintenanceCleanupResult)
def post_receipt_cleanup(
    db: DBSession,
    current_user: SuperadminUser,
) -> ReceiptMaintenanceCleanupResult:
    del current_user
    return cleanup_receipt_history(db)
