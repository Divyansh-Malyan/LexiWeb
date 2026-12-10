import asyncio
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.schemas.ai import (
    AIStatusResponse,
    GenerateRequest,
    GenerateResponse,
    SimplifyRequest,
    SimplifyResponse,
    SummarizeRequest,
    SummarizeResponse,
)
from app.services.ollama import OllamaClient, OllamaError, OllamaLengthLimitError
from app.services.simplification import (
    SimplificationInputTooLargeError,
    SimplificationService,
)
from app.services.summarization import SummarizationError, SummarizationService

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])

METRIC_KEYS = (
    "total_duration",
    "load_duration",
    "prompt_eval_count",
    "prompt_eval_duration",
    "eval_count",
    "eval_duration",
)


def _client(request: Request) -> OllamaClient:
    return request.app.state.ollama


@router.get("/status", response_model=AIStatusResponse)
async def status(request: Request) -> AIStatusResponse:
    client = _client(request)
    model = client.settings.ollama_model
    if not await client.is_available():
        return AIStatusResponse(
            ollama_connected=False,
            required_model=model,
            model_available=False,
            message="Ollama is not running. Start it with `ollama serve`.",
        )
    try:
        available = model in await client.installed_models()
    except OllamaError:
        return AIStatusResponse(
            ollama_connected=True,
            required_model=model,
            model_available=False,
            message="Ollama responded, but its installed models could not be read.",
        )
    return AIStatusResponse(
        ollama_connected=True,
        required_model=model,
        model_available=available,
        message=(
            "Ollama and the required model are ready."
            if available
            else f"Install the required model manually with `ollama pull {model}`."
        ),
    )


@router.post("/generate", response_model=GenerateResponse)
async def generate(body: GenerateRequest, request: Request):
    settings = request.app.state.settings
    if not settings.generation_enabled:
        raise HTTPException(status_code=404, detail="Not found")
    if len(body.prompt) > settings.max_input_length:
        raise HTTPException(
            status_code=422,
            detail=f"Prompt exceeds maximum length of {settings.max_input_length} characters",
        )
    client = _client(request)
    if not body.stream:
        payload = await client.generate(body.prompt)
        metrics = {key: payload[key] for key in METRIC_KEYS if key in payload}
        return GenerateResponse(
            response=payload["response"],
            model=payload.get("model", settings.ollama_model),
            done=True,
            metrics=metrics,
        )

    async def events() -> AsyncIterator[bytes]:
        try:
            async with client.stream_generate(body.prompt) as chunks:
                async for chunk in chunks:
                    yield (json.dumps(chunk, separators=(",", ":")) + "\n").encode()
        except OllamaError as exc:
            event = {"error": {"code": exc.code, "message": str(exc)}}
            yield (json.dumps(event, separators=(",", ":")) + "\n").encode()

    return StreamingResponse(events(), media_type="application/x-ndjson")


@router.post("/summarize", response_model=SummarizeResponse)
async def summarize(body: SummarizeRequest, request: Request):
    settings = request.app.state.settings
    if len(body.text) > settings.summary_max_input_length:
        raise HTTPException(
            status_code=422,
            detail=f"Text exceeds maximum summary length of {settings.summary_max_input_length} characters",
        )

    async def summary_events() -> AsyncIterator[dict]:
        service = SummarizationService(settings, _client(request))
        try:
            async with asyncio.timeout(settings.summary_processing_timeout_seconds):
                async for event in service.events(body.text, body.format, body.progressive):
                    yield event
        except TimeoutError:
            yield {
                "error": {
                    "code": "summary_timeout",
                    "message": "Summarization exceeded the configured processing time",
                    "status_code": 504,
                }
            }
        except (OllamaError, SummarizationError) as exc:
            yield {
                "error": {
                    "code": getattr(exc, "code", "summarization_failed"),
                    "message": str(exc),
                    "status_code": getattr(exc, "status_code", 502),
                }
            }

    if not body.stream:
        text_parts: list[str] = []
        final: dict | None = None
        async for event in summary_events():
            if "error" in event:
                error = event["error"]
                raise HTTPException(status_code=error["status_code"], detail=error["message"])
            if event.get("event") == "chunk":
                text_parts.append(event.get("response", ""))
            elif event.get("event") == "unit":
                text_parts.append(event.get("response", "") + "\n")
            elif event.get("event") == "done":
                text_parts.append(event.get("response", ""))
                final = event
        if final is None:
            raise HTTPException(status_code=502, detail="Summarization ended unexpectedly")
        return SummarizeResponse(
            text="".join(text_parts),
            format=body.format,
            model=settings.ollama_model,
            done=True,
            strategy=final["strategy"],
            chunk_count=final["chunk_count"],
            model_calls=final["model_calls"],
        )

    async def encoded_events() -> AsyncIterator[bytes]:
        async for event in summary_events():
            yield (json.dumps(event, separators=(",", ":")) + "\n").encode()

    return StreamingResponse(encoded_events(), media_type="application/x-ndjson")


@router.post("/simplify", response_model=SimplifyResponse)
async def simplify(body: SimplifyRequest, request: Request):
    settings = request.app.state.settings
    try:
        task = SimplificationService(settings).build_task(body.text, body.level)
    except SimplificationInputTooLargeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    client = _client(request)
    if not body.stream:
        payload = await client.generate(task.prompt, num_predict=None)
        return SimplifyResponse(
            text=payload["response"],
            level=body.level,
            model=payload.get("model", settings.ollama_model),
            done=True,
            metrics={key: payload[key] for key in METRIC_KEYS if key in payload},
        )

    async def events() -> AsyncIterator[bytes]:
        try:
            async with client.stream_generate(task.prompt, num_predict=None) as chunks:
                async for chunk in chunks:
                    if chunk.get("done_reason") == "length":
                        raise OllamaLengthLimitError(
                            "Ollama stopped because the context or generation limit was reached"
                        )
                    yield (json.dumps(chunk, separators=(",", ":")) + "\n").encode()
        except OllamaError as exc:
            event = {"error": {"code": exc.code, "message": str(exc)}}
            yield (json.dumps(event, separators=(",", ":")) + "\n").encode()

    return StreamingResponse(events(), media_type="application/x-ndjson")
