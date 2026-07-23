from enum import StrEnum


class AccessRole(StrEnum):
    VIEWER = "viewer"
    EDITOR = "editor"
    MANAGER = "manager"


class PermissionGroup(StrEnum):
    SUPERADMIN = "superadmin"
    ADMIN = "admin"
    USER = "user"


class LocaleCode(StrEnum):
    ZH_CN = "zh-CN"
    EN_US = "en-US"


class SettlementMode(StrEnum):
    MANUAL = "manual"
    SCHEDULED = "scheduled"


class SettlementCycle(StrEnum):
    MANUAL = "manual"
    WEEKLY = "weekly"
    MONTHLY = "monthly"
    CUSTOM = "custom"


class ExpenseSourceType(StrEnum):
    MANUAL = "manual"
    RECEIPT_ASSISTED = "receipt_assisted"


class ExpensePayerMode(StrEnum):
    SINGLE = "single"
    MULTI = "multi"


class ReceiptJobStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    DONE = "done"
    FAILED = "failed"


class ModelGrantEffect(StrEnum):
    ALLOW = "allow"
    DENY = "deny"


class ModelTestStatus(StrEnum):
    PASSED = "passed"
    FAILED = "failed"


class ModelUsageStatus(StrEnum):
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class SettlementBatchStatus(StrEnum):
    DRAFT = "draft"
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"


class TransferStatus(StrEnum):
    PENDING = "pending"
    DONE = "done"
    CANCELLED = "cancelled"
