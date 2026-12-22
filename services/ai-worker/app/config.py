from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def normalize_psycopg_dsn(url: str) -> str:
    """Strip Prisma-specific '?schema=...' query params rejected by libpq/psycopg."""
    parsed = urlparse(url)
    query_pairs = [(k, v) for k, v in parse_qsl(parsed.query) if k.lower() != "schema"]
    clean_query = urlencode(query_pairs)
    return urlunparse(parsed._replace(query=clean_query))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    env: str = Field(default="development", alias="ENV")
    port: int = Field(default=8001, alias="PORT")
    database_url: str = Field(..., alias="DATABASE_URL")

    s3_endpoint: str | None = Field(default=None, alias="S3_ENDPOINT")
    s3_region: str = Field(default="us-east-1", alias="S3_REGION")
    s3_bucket: str = Field(default="tenderly-documents", alias="S3_BUCKET")
    s3_access_key_id: str | None = Field(default=None, alias="S3_ACCESS_KEY_ID")
    s3_secret_access_key: str | None = Field(default=None, alias="S3_SECRET_ACCESS_KEY")
    s3_force_path_style: bool = Field(default=True, alias="S3_FORCE_PATH_STYLE")

    ai_mode: str = Field(default="mock", alias="AI_MODE")
    openai_api_key: str | None = Field(default=None, alias="OPENAI_API_KEY")
    openai_org_id: str | None = Field(default=None, alias="OPENAI_ORG_ID")
    openai_project_id: str | None = Field(default=None, alias="OPENAI_PROJECT_ID")
    openai_model: str = Field(default="gpt-4o-2024-08-06", alias="OPENAI_MODEL")
    openai_timeout_seconds: float = Field(default=120.0, alias="OPENAI_TIMEOUT_SECONDS")
    openai_zdr_verified: bool = Field(default=False, alias="OPENAI_ZDR_VERIFIED")
    ollama_base_url: str = Field(
        default="http://host.docker.internal:11434/v1", alias="OLLAMA_BASE_URL"
    )
    ollama_model: str = Field(default="qwen2.5:7b", alias="OLLAMA_MODEL")

    worker_poll_interval_seconds: float = Field(default=1.0, alias="WORKER_POLL_INTERVAL_SECONDS")
    worker_lease_seconds: int = Field(default=300, alias="WORKER_LEASE_SECONDS")
    worker_enabled: bool = Field(default=True, alias="WORKER_ENABLED")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    @model_validator(mode="after")
    def validate_runtime_security(self) -> Settings:
        if self.ai_mode not in {"mock", "openai", "ollama"}:
            raise ValueError("AI_MODE must be 'mock', 'openai', or 'ollama'.")
        if self.env not in {"development", "test", "staging", "production"}:
            raise ValueError("ENV must be development, test, staging, or production.")
        if self.ai_mode == "openai" and not self.openai_api_key:
            raise ValueError("OPENAI_API_KEY is required when AI_MODE=openai.")
        if self.env in {"staging", "production"} and self.ai_mode == "openai":
            if not self.openai_zdr_verified:
                raise ValueError(
                    "BD-05 Gate: OPENAI_ZDR_VERIFIED must be true before processing real "
                    "procurement documents via OpenAI API in staging/production."
                )
        return self

    @property
    def psycopg_dsn(self) -> str:
        return normalize_psycopg_dsn(self.database_url)
