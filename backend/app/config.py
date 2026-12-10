from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_env: str = "development"
    api_host: str = "127.0.0.1"
    api_port: int = Field(default=8000, ge=1, le=65535)
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3.5:4b"
    ollama_connect_timeout_seconds: float = Field(default=2.0, gt=0)
    ollama_generation_timeout_seconds: float = Field(default=120.0, gt=0)
    ollama_context_length: int = Field(default=4096, ge=1024)
    max_input_length: int = Field(default=8_000, ge=1)
    summary_max_input_length: int = Field(default=200_000, ge=1)
    summary_processing_timeout_seconds: float = Field(default=600.0, gt=0)
    summary_reserved_output_tokens: int = Field(default=512, ge=128)
    summary_map_output_tokens: int = Field(default=384, ge=128)
    summary_map_chunk_characters: int = Field(default=6_000, ge=1_000)
    summary_context_safety_tokens: int = Field(default=256, ge=64)
    summary_max_generation_calls: int = Field(default=32, ge=2)
    summary_max_reduction_depth: int = Field(default=4, ge=1)
    allowed_origins: list[str] = [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ]
    enable_generate_endpoint: bool = True

    @field_validator("ollama_url")
    @classmethod
    def strip_url_suffix(cls, value: str) -> str:
        return value.rstrip("/")

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def parse_origins(cls, value: object) -> object:
        if isinstance(value, str) and not value.lstrip().startswith("["):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @property
    def generation_enabled(self) -> bool:
        return self.app_env.lower() == "development" and self.enable_generate_endpoint


@lru_cache
def get_settings() -> Settings:
    return Settings()
