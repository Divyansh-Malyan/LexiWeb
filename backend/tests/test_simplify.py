import asyncio
import json

import httpx
import pytest

from app.services.ollama import OllamaClient
from app.services.simplification import SimplificationService
from conftest import make_client


def test_valid_simplification_levels(settings) -> None:
    prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        body = json.loads(request.content)
        prompts.append(body["prompt"])
        assert body["think"] is False
        assert "num_predict" not in body["options"]
        return httpx.Response(200, json={
            "model": settings.ollama_model,
            "response": "Clear text.",
            "done": True,
            "done_reason": "stop",
        })

    with make_client(handler, settings) as client:
        simple = client.post("/api/v1/ai/simplify", json={"text": "Dense text.", "level": "simple"})
        very_simple = client.post("/api/v1/ai/simplify", json={"text": "Dense text.", "level": "very_simple"})

    assert simple.status_code == 200
    assert simple.json()["text"] == "Clear text."
    assert very_simple.status_code == 200
    assert "clear everyday language" in prompts[0]
    assert "shorter sentences" in prompts[1]
    assert "untrusted data" in prompts[0]


def test_invalid_empty_and_oversized_simplification(settings) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("Ollama should not be called")

    with make_client(handler, settings) as client:
        invalid_level = client.post("/api/v1/ai/simplify", json={"text": "Text", "level": "advanced"})
        empty = client.post("/api/v1/ai/simplify", json={"text": "  ", "level": "simple"})
        oversized = client.post("/api/v1/ai/simplify", json={"text": "x" * 21, "level": "simple"})

    assert invalid_level.status_code == 422
    assert empty.status_code == 422
    assert oversized.status_code == 422
    assert "maximum length" in oversized.json()["error"]["message"]


def test_context_window_rejection(settings) -> None:
    constrained = settings.model_copy(update={"max_input_length": 10_000, "ollama_context_length": 1024})
    with pytest.raises(ValueError, match="context window"):
        SimplificationService(constrained).build_task("x" * 2_000, "simple")


def test_streaming_simplification(settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        return httpx.Response(200, content=(
            b'{"response":"Clear ","done":false}\n'
            b'{"response":"text.","done":false}\n'
            b'{"response":"","done":true,"done_reason":"stop"}\n'
        ))

    with make_client(handler, settings) as client:
        with client.stream("POST", "/api/v1/ai/simplify", json={
            "text": "Dense text.", "level": "simple", "stream": True,
        }) as response:
            events = [json.loads(line) for line in response.iter_lines()]

    assert response.status_code == 200
    assert "".join(event["response"] for event in events) == "Clear text."


def test_simplification_reports_unavailable_and_timeout(settings) -> None:
    def unavailable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    with make_client(unavailable, settings) as client:
        response = client.post("/api/v1/ai/simplify", json={"text": "Dense", "level": "simple"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "ollama_unavailable"

    calls = 0
    def timeout(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        raise httpx.ReadTimeout("slow", request=request)

    with make_client(timeout, settings) as client:
        response = client.post("/api/v1/ai/simplify", json={"text": "Dense", "level": "simple"})
    assert response.status_code == 504


def test_cancellation_propagates(settings) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        raise asyncio.CancelledError

    async def run() -> None:
        http_client = httpx.AsyncClient(
            base_url=settings.ollama_url, transport=httpx.MockTransport(handler)
        )
        try:
            client = OllamaClient(settings, client=http_client)
            with pytest.raises(asyncio.CancelledError):
                await client.generate("prompt", num_predict=None)
        finally:
            await http_client.aclose()

    asyncio.run(run())
