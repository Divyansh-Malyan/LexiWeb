import json

import httpx

from conftest import make_client


def test_status_when_ollama_unavailable(settings) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    with make_client(handler, settings) as client:
        response = client.get("/api/v1/ai/status")

    assert response.status_code == 200
    assert response.json()["ollama_connected"] is False
    assert response.json()["model_available"] is False


def test_status_when_required_model_is_missing(settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/version":
            return httpx.Response(200, json={"version": "test"})
        return httpx.Response(200, json={"models": [{"name": "other:latest"}]})

    with make_client(handler, settings) as client:
        response = client.get("/api/v1/ai/status")

    assert response.status_code == 200
    assert response.json()["ollama_connected"] is True
    assert response.json()["model_available"] is False
    assert "ollama pull" in response.json()["message"]


def test_valid_generation_request(settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        payload = json.loads(request.content)
        assert payload["think"] is False
        assert payload["options"]["num_ctx"] == 4096
        return httpx.Response(
            200,
            json={
                "model": settings.ollama_model,
                "response": "Hello",
                "done": True,
                "total_duration": 10,
            },
        )

    with make_client(handler, settings) as client:
        response = client.post("/api/v1/ai/generate", json={"prompt": "Hi"})

    assert response.status_code == 200
    assert response.json()["response"] == "Hello"
    assert response.json()["metrics"]["total_duration"] == 10


def test_invalid_and_oversized_input(settings) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("Ollama should not be called")

    with make_client(handler, settings) as client:
        blank = client.post("/api/v1/ai/generate", json={"prompt": "   "})
        oversized = client.post(
            "/api/v1/ai/generate", json={"prompt": "x" * 21}
        )

    assert blank.status_code == 422
    assert blank.json()["error"]["code"] == "invalid_request"
    assert oversized.status_code == 422


def test_streaming_response_is_ndjson(settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        return httpx.Response(
            200,
            content=(
                b'{"model":"qwen3.5:4b","response":"Hel","done":false}\n'
                b'{"model":"qwen3.5:4b","response":"lo","done":true}\n'
            ),
            headers={"content-type": "application/x-ndjson"},
        )

    with make_client(handler, settings) as client:
        with client.stream(
            "POST", "/api/v1/ai/generate", json={"prompt": "Hi", "stream": True}
        ) as response:
            lines = list(response.iter_lines())

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-ndjson")
    assert [json.loads(line)["response"] for line in lines] == ["Hel", "lo"]


def test_generation_timeout(settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        raise httpx.ReadTimeout("slow", request=request)

    with make_client(handler, settings) as client:
        response = client.post("/api/v1/ai/generate", json={"prompt": "Hi"})

    assert response.status_code == 504
    assert response.json()["error"]["code"] == "ollama_timeout"


def test_generation_connection_failure(settings) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        raise httpx.ConnectError("offline", request=request)

    with make_client(handler, settings) as client:
        response = client.post("/api/v1/ai/generate", json={"prompt": "Hi"})

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "ollama_unavailable"
