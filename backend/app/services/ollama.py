import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx

from app.config import Settings


class OllamaError(Exception):
    code = "ollama_error"
    status_code = 502


class OllamaUnavailableError(OllamaError):
    code = "ollama_unavailable"
    status_code = 503


class OllamaModelMissingError(OllamaError):
    code = "ollama_model_missing"
    status_code = 503


class OllamaTimeoutError(OllamaError):
    code = "ollama_timeout"
    status_code = 504


class OllamaResponseError(OllamaError):
    code = "ollama_invalid_response"


class OllamaLengthLimitError(OllamaError):
    code = "ollama_length_limit"


class OllamaClient:
    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None):
        self.settings = settings
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            base_url=settings.ollama_url,
            timeout=httpx.Timeout(
                connect=settings.ollama_connect_timeout_seconds,
                read=settings.ollama_generation_timeout_seconds,
                write=settings.ollama_connect_timeout_seconds,
                pool=settings.ollama_connect_timeout_seconds,
            ),
        )

    async def close(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    async def is_available(self) -> bool:
        try:
            response = await self._client.get("/api/version")
            response.raise_for_status()
            return True
        except (httpx.HTTPError, ValueError):
            return False

    async def installed_models(self) -> set[str]:
        try:
            response = await self._client.get("/api/tags")
            response.raise_for_status()
            payload = response.json()
            models = payload["models"]
            if not isinstance(models, list):
                raise TypeError
            return {
                name
                for item in models
                if isinstance(item, dict)
                for name in (item.get("name") or item.get("model"),)
                if isinstance(name, str)
            }
        except httpx.TimeoutException as exc:
            raise OllamaTimeoutError("Ollama model discovery timed out") from exc
        except httpx.ConnectError as exc:
            raise OllamaUnavailableError("Ollama is not running at the configured URL") from exc
        except httpx.HTTPError as exc:
            raise OllamaUnavailableError("Ollama model discovery failed") from exc
        except (ValueError, KeyError, TypeError) as exc:
            raise OllamaResponseError("Ollama returned an unexpected model list") from exc

    async def require_model(self) -> None:
        if self.settings.ollama_model not in await self.installed_models():
            raise OllamaModelMissingError(
                f"Required model '{self.settings.ollama_model}' is not installed"
            )

    def _generation_payload(
        self, prompt: str, stream: bool, num_predict: int | None = 256,
        temperature: float = 0.2,
    ) -> dict[str, Any]:
        options: dict[str, Any] = {
            "temperature": temperature,
            "num_ctx": self.settings.ollama_context_length,
        }
        if num_predict is not None:
            options["num_predict"] = num_predict
        return {
            "model": self.settings.ollama_model,
            "prompt": prompt,
            "stream": stream,
            "think": False,
            "keep_alive": "10m",
            "options": options,
        }

    async def generate(
        self, prompt: str, num_predict: int | None = 256, temperature: float = 0.2
    ) -> dict[str, Any]:
        await self.require_model()
        try:
            response = await self._client.post(
                "/api/generate",
                json=self._generation_payload(
                    prompt, stream=False, num_predict=num_predict, temperature=temperature
                ),
            )
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload.get("response"), str) or payload.get("done") is not True:
                raise OllamaResponseError("Ollama returned an incomplete generation response")
            if payload.get("done_reason") == "length":
                raise OllamaLengthLimitError(
                    "Ollama stopped because the context or generation limit was reached"
                )
            return payload
        except httpx.TimeoutException as exc:
            raise OllamaTimeoutError("Ollama generation timed out") from exc
        except httpx.ConnectError as exc:
            raise OllamaUnavailableError("Ollama is not running at the configured URL") from exc
        except httpx.HTTPStatusError as exc:
            raise OllamaError("Ollama rejected the generation request") from exc
        except ValueError as exc:
            raise OllamaResponseError("Ollama returned invalid JSON") from exc

    @asynccontextmanager
    async def stream_generate(
        self, prompt: str, num_predict: int | None = 256, temperature: float = 0.2
    ) -> AsyncIterator[AsyncIterator[dict[str, Any]]]:
        await self.require_model()
        try:
            async with self._client.stream(
                "POST",
                "/api/generate",
                json=self._generation_payload(
                    prompt, stream=True, num_predict=num_predict, temperature=temperature
                ),
            ) as response:
                response.raise_for_status()

                async def chunks() -> AsyncIterator[dict[str, Any]]:
                    try:
                        async for line in response.aiter_lines():
                            if not line:
                                continue
                            try:
                                item = json.loads(line)
                            except json.JSONDecodeError as exc:
                                raise OllamaResponseError(
                                    "Ollama returned malformed streaming data"
                                ) from exc
                            if not isinstance(item, dict) or not isinstance(
                                item.get("response", ""), str
                            ):
                                raise OllamaResponseError(
                                    "Ollama returned an unexpected streaming event"
                                )
                            yield item
                    except httpx.TimeoutException as exc:
                        raise OllamaTimeoutError("Ollama streaming generation timed out") from exc

                yield chunks()
        except httpx.TimeoutException as exc:
            raise OllamaTimeoutError("Ollama streaming generation timed out") from exc
        except httpx.ConnectError as exc:
            raise OllamaUnavailableError("Ollama is not running at the configured URL") from exc
        except httpx.HTTPStatusError as exc:
            raise OllamaError("Ollama rejected the streaming request") from exc
