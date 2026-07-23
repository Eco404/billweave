from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = Field(default="development", alias="APP_ENV")
    secret_key: str = Field(default="change-me", alias="BILLWEAVE_SECRET_KEY")
    encryption_key: str | None = Field(default=None, alias="BILLWEAVE_ENCRYPTION_KEY")
    database_url: str = Field(default="sqlite:///./data/billweave.db", alias="BILLWEAVE_DATABASE_URL")
    storage_dir: str = Field(default="./storage", alias="BILLWEAVE_STORAGE_DIR")
    plugins_dir: str = Field(default="./plugins", alias="BILLWEAVE_PLUGINS_DIR")
    plugin_data_dir: str = Field(default="./plugin_data", alias="BILLWEAVE_PLUGIN_DATA_DIR")
    plugin_config_dir: str = Field(default="./config", alias="BILLWEAVE_PLUGIN_CONFIG_DIR")
    plugin_max_archive_mb: int = Field(default=25, alias="BILLWEAVE_PLUGIN_MAX_ARCHIVE_MB", ge=1, le=500)
    plugin_max_unpacked_mb: int = Field(default=100, alias="BILLWEAVE_PLUGIN_MAX_UNPACKED_MB", ge=1, le=2000)
    session_cookie_name: str = Field(default="billweave_session", alias="BILLWEAVE_SESSION_COOKIE_NAME")
    session_ttl_hours: int = Field(default=168, alias="BILLWEAVE_SESSION_TTL_HOURS")
    session_cleanup_poll_seconds: int = Field(default=3600, alias="BILLWEAVE_SESSION_CLEANUP_POLL_SECONDS")
    cors_origins: str = Field(default="http://localhost:5173,http://localhost:8000", alias="BILLWEAVE_CORS_ORIGINS")
    scheduler_enabled: bool = Field(default=True, alias="BILLWEAVE_SCHEDULER_ENABLED")
    receipt_poll_seconds: int = Field(default=2, alias="BILLWEAVE_RECEIPT_POLL_SECONDS", ge=1, le=3600)
    receipt_maintenance_poll_seconds: int = Field(
        default=3600,
        alias="BILLWEAVE_RECEIPT_MAINTENANCE_POLL_SECONDS",
        ge=60,
        le=604800,
    )
    settlement_poll_seconds: int = Field(default=3600, alias="BILLWEAVE_SETTLEMENT_POLL_SECONDS")
    model_daily_timezone: str = Field(default="UTC", alias="BILLWEAVE_MODEL_DAILY_TIMEZONE")

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def storage_path(self) -> Path:
        return Path(self.storage_dir).resolve()

    @property
    def plugins_path(self) -> Path:
        return Path(self.plugins_dir).resolve()

    @property
    def plugin_data_path(self) -> Path:
        return Path(self.plugin_data_dir).resolve()

    @property
    def plugin_config_path(self) -> Path:
        return Path(self.plugin_config_dir).resolve()

    @property
    def frontend_dist_path(self) -> Path:
        docker_path = Path("frontend_dist").resolve()
        if docker_path.exists():
            return docker_path
        return Path("frontend/dist").resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()
