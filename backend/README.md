# LexiWeb Backend

Local-only FastAPI foundation for LexiWeb and its Ollama model. It sends prompts
only to the configured Ollama URL; no cloud AI provider is used.

## Setup

Python 3.12 is required. From `backend`:

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
```

Start Ollama (skip this if the desktop application already runs its server), then
start the API:

```sh
ollama serve
source .venv/bin/activate
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

The required `qwen3.5:4b` model must already be installed. The API deliberately
does not download or replace models.

## Endpoints

```sh
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/api/v1/ai/status
curl -H 'Content-Type: application/json' \
  -d '{"prompt":"Reply with one short greeting.","stream":false}' \
  http://127.0.0.1:8000/api/v1/ai/generate
curl -N -H 'Content-Type: application/json' \
  -d '{"prompt":"Count from one to three.","stream":true}' \
  http://127.0.0.1:8000/api/v1/ai/generate
curl -N -H 'Content-Type: application/json' \
  -d '{"text":"The committee deferred implementation pending further review.","level":"simple","stream":true}' \
  http://127.0.0.1:8000/api/v1/ai/simplify
curl -N -H 'Content-Type: application/json' \
  -d '{"text":"Paste an article here.","format":"key_points","stream":true}' \
  http://127.0.0.1:8000/api/v1/ai/summarize
```

Streaming uses newline-delimited JSON (`application/x-ndjson`). Summarization emits
progress events before incrementally forwarding only the final summary. An error after streaming begins is emitted as an NDJSON
`error` event because the HTTP status and headers have already been sent.
Reader Mode requests can add `"progressive":true`. Long inputs first use sparse,
section-aware extractive compression and then stream one final Qwen generation.
If adequate section coverage cannot fit safely, the bounded hierarchical fallback
emits ordered `unit` events. Both paths finish with a separate `done` event. The
default remains `false`, preserving selected-text summarization behavior.

Summary length and generation budgets adapt to the source word count. Long inputs
are split on document boundaries into context-safe map chunks; the configurable
`SUMMARY_MAP_CHUNK_CHARACTERS` ceiling also limits information density for the
local 4B model. Source content is never truncated.

Run automated tests (Ollama is mocked and need not be running):

```sh
source .venv/bin/activate
pytest
```

## Configuration and local security

Copy `.env.example` to `.env` and adjust it locally. `ALLOWED_ORIGINS` is a
comma-separated list or JSON array. Chrome extensions have origins of the form
`chrome-extension://<extension-id>`; add the exact unpacked/installed extension
ID here. The extension manifest permits only HTTP requests to the loopback hosts
`127.0.0.1` and `localhost`; it does not permit remote AI hosts.

Both FastAPI and Ollama bind to loopback by default. Do not change them to
`0.0.0.0` without adding authentication and network controls. CORS only controls
browser access; it is not authentication, and any local process can call the API.
The generic generation route exists only when `APP_ENV=development` and
`ENABLE_GENERATE_ENDPOINT=true`. Prompts are validated and are never logged by
application code, but Ollama and development-server logs remain part of the local
trust boundary. Avoid `--reload` outside development.
