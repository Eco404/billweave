from pydantic import Field

from backend.app.schemas.common import APIModel


class ReceiptMaintenanceSettings(APIModel):
    result_version_retention_count: int = Field(default=20, ge=1, le=1000)
    failed_job_retention_days: int = Field(default=30, ge=1, le=3650)


class ReceiptMaintenanceCleanupResult(APIModel):
    removed_result_versions: int
    removed_failed_jobs: int
