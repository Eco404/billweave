from fastapi import APIRouter

from backend.app.api.routes import (
    attachments,
    auth,
    events,
    expense_drafts,
    expenses,
    ledger_members,
    ledgers,
    model_providers,
    plugin_configurations,
    receipt_jobs,
    settlements,
    setup,
    system_capabilities,
    system_model_providers,
    system_maintenance,
    system_plugins,
    user_groups,
    users,
)

api_router = APIRouter()
api_router.include_router(setup.router, prefix="/setup", tags=["setup"])
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(events.router, tags=["events"])
api_router.include_router(users.router, prefix="/users", tags=["users"])
api_router.include_router(user_groups.router, prefix="/user-groups", tags=["user-groups"])
api_router.include_router(system_capabilities.router, prefix="/system/capabilities", tags=["system-capabilities"])
api_router.include_router(system_plugins.router, prefix="/system/plugins", tags=["system-plugins"])
api_router.include_router(system_model_providers.router, prefix="/system/model-providers", tags=["system-model-providers"])
api_router.include_router(system_maintenance.router, prefix="/system/maintenance", tags=["system-maintenance"])
api_router.include_router(model_providers.router, prefix="/model-providers", tags=["model-providers"])
api_router.include_router(plugin_configurations.router, prefix="/plugins", tags=["plugins"])
api_router.include_router(ledgers.router, prefix="/ledgers", tags=["ledgers"])
api_router.include_router(ledger_members.router, prefix="/ledgers/{ledger_id}/members", tags=["ledger-members"])
api_router.include_router(expenses.router, prefix="/ledgers/{ledger_id}/expenses", tags=["expenses"])
api_router.include_router(expense_drafts.router, prefix="/ledgers/{ledger_id}/expense-drafts", tags=["expense-drafts"])
api_router.include_router(attachments.router, prefix="/ledgers/{ledger_id}/attachments", tags=["attachments"])
api_router.include_router(receipt_jobs.router, prefix="/ledgers/{ledger_id}/receipt-jobs", tags=["receipt-jobs"])
api_router.include_router(settlements.router, prefix="/ledgers/{ledger_id}", tags=["settlements"])
