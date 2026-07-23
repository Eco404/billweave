from backend.app.models.attachment import Attachment, ReceiptParseJob
from backend.app.core.messages import build_message, get_message_code
from backend.app.models.enums import AccessRole
from backend.app.models.expense import Expense
from backend.app.models.ledger import Ledger, LedgerMember, LedgerUserPreference
from backend.app.models.settlement import SettlementBatch
from backend.app.models.user import User
from backend.app.schemas.auth import CurrentUserResponse
from backend.app.schemas.expense import ExpenseParticipantAmountRead, ExpenseRead
from backend.app.schemas.ledger import LedgerAccessAssignment, LedgerMemberRead, LedgerRead
from backend.app.schemas.receipt import AttachmentRead, AttachmentUploadResponse, ReceiptJobRead
from backend.app.schemas.settlement import SettlementBatchRead, SettlementTransferRead
from backend.app.schemas.user import UserOptionRead, UserRead
from backend.app.services.expense_service import is_expense_locked


def serialize_user(user: User) -> UserRead:
    return UserRead.model_validate(user)


def serialize_current_user(user: User) -> CurrentUserResponse:
    return CurrentUserResponse.model_validate(user)


def serialize_user_option(user: User) -> UserOptionRead:
    return UserOptionRead(id=user.id, username=user.username, email=user.email, is_active=user.is_active)


def _ledger_preference_for_user(ledger: Ledger, current_user_id: int) -> LedgerUserPreference | None:
    return next((item for item in ledger.preferences if item.user_id == current_user_id), None)


def serialize_ledger(ledger: Ledger, current_user_role: AccessRole, current_user_id: int) -> LedgerRead:
    preference = _ledger_preference_for_user(ledger, current_user_id)
    return LedgerRead(
        id=ledger.id,
        name=ledger.name,
        currency=ledger.currency,
        settlement_mode=ledger.settlement_mode,
        settlement_cycle=ledger.settlement_cycle,
        settlement_day=ledger.settlement_day,
        draft_auto_cleanup_enabled=ledger.draft_auto_cleanup_enabled,
        draft_expiry_hours=ledger.draft_expiry_hours,
        created_by_user_id=ledger.created_by_user_id,
        created_at=ledger.created_at,
        updated_at=ledger.updated_at,
        current_user_role=current_user_role,
        is_pinned=preference.is_pinned if preference else False,
        is_archived=preference.is_archived if preference else False,
        visible_users=[
            LedgerAccessAssignment(user_id=access.user_id, access_role=access.access_role)
            for access in sorted(ledger.accesses, key=lambda item: item.user_id)
        ],
    )


def serialize_ledger_member(member: LedgerMember) -> LedgerMemberRead:
    return LedgerMemberRead.model_validate(member)


def serialize_expense(db, expense: Expense) -> ExpenseRead:
    attachment_id = next((attachment.id for attachment in expense.attachment_links), None)
    return ExpenseRead(
        id=expense.id,
        ledger_id=expense.ledger_id,
        payer_mode=expense.payer_mode,
        payer_member_id=expense.payer_member_id,
        payers=[
            ExpenseParticipantAmountRead(id=payer.id, member_id=payer.member_id, amount_cents=payer.amount_cents)
            for payer in expense.payers
        ],
        note=expense.note,
        expense_date=expense.expense_date,
        total_amount_cents=expense.total_amount_cents,
        currency=expense.currency,
        source_type=expense.source_type,
        attachment_id=attachment_id,
        receipt_parse_job_id=expense.receipt_parse_job_id,
        created_by_user_id=expense.created_by_user_id,
        updated_by_user_id=expense.updated_by_user_id,
        created_at=expense.created_at,
        updated_at=expense.updated_at,
        shares=[
            ExpenseParticipantAmountRead(id=share.id, member_id=share.member_id, amount_cents=share.amount_cents)
            for share in expense.shares
        ],
        allocation_input=expense.allocation_input_json,
        is_locked=is_expense_locked(db, expense.id),
    )


def serialize_attachment(attachment: Attachment) -> AttachmentRead:
    return AttachmentRead.model_validate(attachment)


def serialize_receipt_job(job: ReceiptParseJob) -> ReceiptJobRead:
    error_code = get_message_code(job.error_message)
    return ReceiptJobRead(
        id=job.id,
        ledger_id=job.ledger_id,
        attachment_id=job.attachment_id,
        status=job.status,
        raw_text=job.raw_text,
        parsed_result_json=job.parsed_result_json,
        error=build_message(error_code) if error_code else None,
        provider_plugin_id=job.provider_plugin_id,
        requested_by_user_id=job.requested_by_user_id,
        model_profile_id=job.model_profile_id,
        created_at=job.created_at,
        updated_at=job.updated_at,
        finished_at=job.finished_at,
    )


def serialize_attachment_upload(attachment: Attachment, job: ReceiptParseJob | None) -> AttachmentUploadResponse:
    return AttachmentUploadResponse(
        attachment=serialize_attachment(attachment),
        receipt_job=serialize_receipt_job(job) if job is not None else None,
    )


def serialize_batch(batch: SettlementBatch) -> SettlementBatchRead:
    return SettlementBatchRead(
        id=batch.id,
        ledger_id=batch.ledger_id,
        mode=batch.mode,
        period_start=batch.period_start,
        period_end=batch.period_end,
        status=batch.status,
        scope_hash=batch.scope_hash,
        created_by_user_id=batch.created_by_user_id,
        created_at=batch.created_at,
        confirmed_at=batch.confirmed_at,
        note=batch.note,
        expense_ids=[item.expense_id for item in batch.expenses],
        transfers=[
            SettlementTransferRead(
                id=transfer.id,
                from_member_id=transfer.from_member_id,
                to_member_id=transfer.to_member_id,
                amount_cents=transfer.amount_cents,
                status=transfer.status,
                created_at=transfer.created_at,
            )
            for transfer in batch.transfers
        ],
    )
