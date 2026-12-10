import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.services.ollama import OllamaClient


@pytest.fixture
def settings() -> Settings:
    return Settings(_env_file=None, max_input_length=20)


def make_client(handler, settings: Settings) -> TestClient:
    http_client = httpx.AsyncClient(
        base_url=settings.ollama_url,
        transport=httpx.MockTransport(handler),
        timeout=1,
    )
    ollama = OllamaClient(settings, client=http_client)
    return TestClient(create_app(settings, ollama))
