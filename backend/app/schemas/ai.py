from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class GenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=1)
    stream: bool = False

    @field_validator("prompt")
    @classmethod
    def reject_blank_prompt(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("prompt must contain non-whitespace characters")
        return value


class GenerateResponse(BaseModel):
    response: str
    model: str
    done: bool
    metrics: dict[str, Any] = Field(default_factory=dict)


class SimplifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1)
    level: Literal["simple", "very_simple"] = "simple"
    stream: bool = False

    @field_validator("text")
    @classmethod
    def reject_blank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("text must contain non-whitespace characters")
        return value


class SimplifyResponse(BaseModel):
    text: str
    level: Literal["simple", "very_simple"]
    model: str
    done: bool
    metrics: dict[str, Any] = Field(default_factory=dict)


class SummarizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1)
    format: Literal["key_points", "paragraph"] = "key_points"
    stream: bool = False
    progressive: bool = False

    @field_validator("text")
    @classmethod
    def reject_blank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("text must contain non-whitespace characters")
        return value


class SummarizeResponse(BaseModel):
    text: str
    format: Literal["key_points", "paragraph"]
    model: str
    done: bool
    strategy: Literal["direct", "hybrid", "map_reduce"]
    chunk_count: int
    model_calls: int


class AIStatusResponse(BaseModel):
    ollama_connected: bool
    required_model: str
    model_available: bool
    message: str
