import assert from 'node:assert/strict';
import test from 'node:test';

import { checkAIStatus, normalizeAIBaseUrl, streamSimplification, streamSummary } from '../services/aiClient.ts';
import { captureSelectionSnapshot } from '../services/selectionSnapshot.ts';

const jsonResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

test('captures the exact selected text and clones its range', () => {
  const cloned = {} as Range;
  const selection = {
    rangeCount: 1,
    isCollapsed: false,
    toString: () => '  Exact\nselected text.  ',
    getRangeAt: () => ({ cloneRange: () => cloned }),
  } as unknown as Selection;
  const snapshot = captureSelectionSnapshot(selection);
  assert.equal(snapshot?.text, '  Exact\nselected text.  ');
  assert.strictEqual(snapshot?.range, cloned);
});

test('restricts the configurable AI URL to loopback HTTP', () => {
  assert.equal(normalizeAIBaseUrl('http://localhost:9000/path'), 'http://localhost:9000');
  assert.throws(() => normalizeAIBaseUrl('https://example.com'), /local HTTP/);
});

test('validates backend and model status', async () => {
  const validFetch = (async () => jsonResponse({
    ollama_connected: true,
    required_model: 'qwen3.5:4b',
    model_available: true,
    message: 'ready',
  })) as unknown as typeof fetch;
  const status = await checkAIStatus('http://127.0.0.1:8000', validFetch);
  assert.equal(status.model_available, true);
  const invalidFetch = (async () => jsonResponse({ nope: true })) as unknown as typeof fetch;
  await assert.rejects(
    checkAIStatus('http://127.0.0.1:8000', invalidFetch),
    /invalid status/
  );
});

test('renders streaming chunks and sends the selected level', async () => {
  const chunks: string[] = [];
  let requestBody: Record<string, unknown> = {};
  const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response([
      '{"response":"Clear ","done":false}',
      '{"response":"text.","done":false}',
      '{"response":"","done":true,"done_reason":"stop"}',
      '',
    ].join('\n'));
  };
  await streamSimplification({
    text: 'Dense text.', level: 'very_simple', signal: new AbortController().signal,
    onChunk: (chunk) => chunks.push(chunk), fetchImpl: fetchImpl as typeof fetch,
  });
  assert.deepEqual(chunks, ['Clear ', 'text.']);
  assert.equal(requestBody.level, 'very_simple');
  assert.equal(requestBody.stream, true);
});

test('handles unavailable, malformed, incomplete and cancelled requests', async () => {
  const options = {
    text: 'Text', level: 'simple' as const, signal: new AbortController().signal, onChunk: () => {},
  };
  await assert.rejects(streamSimplification({
    ...options,
    fetchImpl: (async () => { throw new TypeError('offline'); }) as typeof fetch,
  }), /Could not connect/);
  await assert.rejects(streamSimplification({
    ...options,
    fetchImpl: (async () => new Response('not-json\n')) as typeof fetch,
  }), /malformed/);
  await assert.rejects(streamSimplification({
    ...options,
    fetchImpl: (async () => new Response('{"response":"partial","done":false}\n')) as typeof fetch,
  }), /before completion/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(streamSimplification({
    ...options,
    signal: controller.signal,
    fetchImpl: (async () => { throw new DOMException('aborted', 'AbortError'); }) as typeof fetch,
  }), (error: unknown) => error instanceof DOMException && error.name === 'AbortError');
  await assert.rejects(streamSimplification({
    ...options,
    fetchImpl: (async () => jsonResponse({ detail: 'Text exceeds the configured limit.' }, 422)) as typeof fetch,
  }), /configured limit/);
});

test('streams summary progress and final chunks with the selected format', async () => {
  const progress: string[] = [];
  const chunks: string[] = [];
  let requestBody: Record<string, unknown> = {};
  const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response([
      '{"event":"progress","message":"Summarizing section 1 of 2…"}',
      '{"event":"chunk","response":"A concise summary.","done":false}',
      '{"event":"done","response":"","done":true}',
      '',
    ].join('\n'));
  };
  await streamSummary({
    text: 'Long article', format: 'paragraph', signal: new AbortController().signal,
    onChunk: (chunk) => chunks.push(chunk), onProgress: (message) => progress.push(message),
    fetchImpl: fetchImpl as typeof fetch,
  });
  assert.deepEqual(progress, ['Summarizing section 1 of 2…']);
  assert.deepEqual(chunks, ['A concise summary.']);
  assert.equal(requestBody.format, 'paragraph');
  assert.equal(requestBody.stream, true);
});

test('sends progressive mode and preserves ordered summary units', async () => {
  const units: Array<[number, string]> = [];
  let requestBody: Record<string, unknown> = {};
  const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response([
      '{"event":"unit","index":1,"response":"First unit."}',
      '{"event":"unit","index":2,"response":"Second unit."}',
      '{"event":"done","response":"","done":true}',
      '',
    ].join('\n'));
  };
  await streamSummary({
    text: 'Article', format: 'key_points', progressive: true,
    signal: new AbortController().signal, onChunk: () => {}, onProgress: () => {},
    onUnit: (index, text) => units.push([index, text]), fetchImpl: fetchImpl as typeof fetch,
  });
  assert.equal(requestBody.progressive, true);
  assert.deepEqual(units, [[1, 'First unit.'], [2, 'Second unit.']]);
});
