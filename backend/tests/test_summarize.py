import asyncio
import json
from contextlib import asynccontextmanager

import httpx
import pytest

from app.config import Settings
from app.services.summarization import (
    SummarizationService,
    SummaryLimitError,
    SummaryNonProgressError,
)
from app.services.ollama import OllamaLengthLimitError
from conftest import make_client


def test_direct_summarization_supports_both_formats(settings) -> None:
    prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.ollama_model}]})
        body = json.loads(request.content)
        prompts.append(body["prompt"])
        return httpx.Response(200, content=(
            b'{"response":"Summary text.","done":false}\n'
            b'{"response":"","done":true,"done_reason":"stop"}\n'
        ))

    configured = settings.model_copy(update={"summary_reserved_output_tokens": 128})
    with make_client(handler, configured) as client:
        points = client.post("/api/v1/ai/summarize", json={
            "text": "A short source.", "format": "key_points", "stream": False,
        })
        paragraph = client.post("/api/v1/ai/summarize", json={
            "text": "A short source.", "format": "paragraph", "stream": False,
        })

    assert points.status_code == 200
    assert points.json()["strategy"] == "direct"
    assert points.json()["text"] == "Summary text."
    assert paragraph.status_code == 200
    assert "1–2 bullets" in prompts[0]
    assert "1–2 sentences" in prompts[1]
    assert "central ideas" in prompts[0]


@pytest.mark.parametrize(
    ("words", "output_format", "target"),
    [
        (50, "key_points", "1–2 bullets"),
        (200, "paragraph", "2–3 sentences"),
        (700, "paragraph", "40–80 words"),
        (2_000, "key_points", "4–6 bullets"),
        (4_000, "paragraph", "100–180 words"),
    ],
)
def test_adaptive_output_targets(words, output_format, target) -> None:
    maximum, description = SummarizationService.output_target(words, output_format)
    assert maximum <= 180
    assert description == target


def test_invalid_empty_and_oversized_summary_input(settings) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("Ollama should not be called")

    configured = settings.model_copy(update={"summary_max_input_length": 20})
    with make_client(handler, configured) as client:
        empty = client.post("/api/v1/ai/summarize", json={"text": " ", "format": "key_points"})
        invalid = client.post("/api/v1/ai/summarize", json={"text": "text", "format": "brief"})
        oversized = client.post("/api/v1/ai/summarize", json={"text": "x" * 21, "format": "paragraph"})
    assert empty.status_code == 422
    assert invalid.status_code == 422
    assert oversized.status_code == 422


def test_paragraph_aware_chunking_and_oversized_paragraphs() -> None:
    text = "Heading\n\nFirst paragraph stays whole.\n\nSecond paragraph stays whole."
    chunks = SummarizationService.chunk_text(text, 40)
    assert chunks == ["Heading\n\nFirst paragraph stays whole.", "Second paragraph stays whole."]
    oversized = SummarizationService.chunk_text(
        "One sentence is short. " + "x" * 90 + ". Final sentence.", 40
    )
    assert all(len(chunk) <= 40 for chunk in oversized)
    assert "".join(chunk.replace("\n\n", "") for chunk in oversized).replace(" ", "")


class FakeOllama:
    def __init__(self, responses: list[str], cancel_at: int | None = None):
        self.responses = responses
        self.cancel_at = cancel_at
        self.calls = 0

    async def generate(
        self, _prompt: str, num_predict: int | None = 256, temperature: float = 0.2
    ):
        self.calls += 1
        if self.cancel_at == self.calls:
            raise asyncio.CancelledError
        response = self.responses[min(self.calls - 1, len(self.responses) - 1)]
        return {"response": response, "done": True, "done_reason": "stop"}

    @asynccontextmanager
    async def stream_generate(
        self, _prompt: str, num_predict: int | None = 256, temperature: float = 0.2
    ):
        self.calls += 1
        if self.cancel_at == self.calls:
            raise asyncio.CancelledError

        async def chunks():
            yield {"response": "Final summary.", "done": False}
            yield {"response": "", "done": True, "done_reason": "stop"}

        yield chunks()


async def collect(service: SummarizationService, text: str):
    return [event async for event in service.events(text, "key_points")]


async def collect_progressive(service: SummarizationService, text: str):
    return [event async for event in service.events(text, "key_points", True)]


def map_reduce_settings(**updates) -> Settings:
    values = {
        "ollama_context_length": 1024,
        "summary_reserved_output_tokens": 128,
        "summary_map_output_tokens": 128,
        "summary_context_safety_tokens": 64,
        "summary_max_generation_calls": 20,
        "summary_max_reduction_depth": 4,
        "summary_max_input_length": 50_000,
    }
    values.update(updates)
    return Settings(_env_file=None, **values)


def test_multi_chunk_map_reduce_and_progress_order() -> None:
    fake = FakeOllama(["Mapped section."])
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    events = asyncio.run(collect(service, "\n\n".join(["A" * 1400, "B" * 1400, "C" * 1400])))
    progress = [event["message"] for event in events if event["event"] == "progress"]
    done = events[-1]
    assert progress[0] == "Preparing article…"
    assert progress[-1] == "Preparing your summary…"
    assert any(message.startswith("Summarizing section 1 of") for message in progress)
    assert done["strategy"] == "map_reduce"
    assert done["chunk_count"] > 1
    assert done["model_calls"] == done["chunk_count"] + 1


def test_progressive_units_are_ordered_and_arrive_before_backend_completion() -> None:
    fake = FakeOllama(["Compact fact."])
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    events = asyncio.run(collect_progressive(
        service, "\n\n".join(["A" * 1400, "B" * 1400, "C" * 1400])
    ))
    units = [event for event in events if event["event"] == "unit"]
    assert units
    assert [unit["index"] for unit in units] == list(range(1, len(units) + 1))
    assert events.index(units[0]) < len(events) - 1
    assert events[-1]["event"] == "done"
    assert events[-1]["progressive"] is True


def test_progressive_long_article_uses_single_hybrid_generation_when_coverage_fits() -> None:
    sections = []
    for index in range(1, 5):
        sections.append(
            f"## Section {index}\n\n"
            f"Central finding {index} preserves an important qualification and measured result. "
            + "Secondary background detail provides an example but is not central. " * 30
        )
    fake = FakeOllama(["unused"])
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    events = asyncio.run(collect_progressive(service, "\n\n".join(sections)))
    assert events[-1]["strategy"] == "hybrid"
    assert events[-1]["model_calls"] == 1
    assert events[-1]["extraction"]["coverage"] >= 0.8
    assert not [event for event in events if event["event"] == "unit"]


def test_recursive_reduction() -> None:
    fake = FakeOllama([*("M" * 600 for _ in range(6)), *("R" * 80 for _ in range(10))])
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    events = asyncio.run(collect(service, "\n\n".join(chr(65 + index) * 1400 for index in range(6))))
    done = events[-1]
    assert done["strategy"] == "map_reduce"
    assert done["model_calls"] > done["chunk_count"] + 1


def test_non_progressing_reduction_and_generation_limit() -> None:
    non_progress = FakeOllama(["N" * 1600])
    service = SummarizationService(map_reduce_settings(), non_progress)  # type: ignore[arg-type]
    with pytest.raises(SummaryNonProgressError):
        asyncio.run(collect(service, "\n\n".join(chr(65 + index) * 1400 for index in range(5))))

    limited = FakeOllama(["Mapped."])
    service = SummarizationService(
        map_reduce_settings(summary_max_generation_calls=2), limited  # type: ignore[arg-type]
    )
    with pytest.raises(SummaryLimitError):
        asyncio.run(collect(service, "\n\n".join(["A" * 1400, "B" * 1400, "C" * 1400])))


def test_cancellation_propagates_during_map_stage() -> None:
    fake = FakeOllama(["Mapped."], cancel_at=2)
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(collect(service, "\n\n".join(["A" * 1400, "B" * 1400, "C" * 1400])))


def test_cancellation_propagates_during_reduce_stage() -> None:
    text = "\n\n".join(chr(65 + index) * 1400 for index in range(6))
    probe = SummarizationService(map_reduce_settings(), FakeOllama(["M" * 600]))  # type: ignore[arg-type]
    map_budget = probe._source_budget(
        lambda value: probe.map_prompt(value, 100), probe.settings.summary_map_output_tokens
    )
    map_calls = len(probe.chunk_text(text, map_budget))
    fake = FakeOllama(["M" * 600], cancel_at=map_calls + 1)
    service = SummarizationService(map_reduce_settings(), fake)  # type: ignore[arg-type]
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(collect(service, text))


def test_intermediate_length_stop_retries_with_strict_full_ceiling() -> None:
    class LengthThenSuccess(FakeOllama):
        async def generate(self, prompt, num_predict=256, temperature=0.2):
            self.calls += 1
            if self.calls == 1:
                raise OllamaLengthLimitError("length")
            assert "STRICT OUTPUT LIMIT" in prompt
            assert num_predict == 384
            return {"response": "Compact map.", "done": True, "done_reason": "stop"}

    fake = LengthThenSuccess([])
    service = SummarizationService(map_reduce_settings(summary_map_output_tokens=384), fake)  # type: ignore[arg-type]
    result = asyncio.run(service._generate("prompt", 200))
    assert result == "Compact map."
    assert service.model_calls == 2


def test_stream_progress_and_ollama_unavailable(settings) -> None:
    def unavailable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    with make_client(unavailable, settings) as client:
        with client.stream("POST", "/api/v1/ai/summarize", json={
            "text": "Short text.", "format": "key_points", "stream": True,
        }) as response:
            events = [json.loads(line) for line in response.iter_lines()]
    assert response.status_code == 200
    assert events[0]["message"] == "Preparing article…"
    assert events[-1]["error"]["code"] == "ollama_unavailable"
