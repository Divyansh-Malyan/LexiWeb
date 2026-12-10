import type { AIErrorBody, AIStatus, AIStreamEvent, SimplificationLevel, SummaryFormat } from '../types/ai';

export const DEFAULT_AI_BASE_URL = 'http://127.0.0.1:8000';

export function normalizeAIBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error('The AI backend must use a local HTTP address.');
  }
  return url.origin;
}

async function responseError(response: Response): Promise<Error> {
  const fallback = response.status === 503
    ? 'Local AI is unavailable. Start Ollama and the LexiWeb backend.'
    : `Local AI request failed (${response.status}).`;
  try {
    const body = await response.json() as AIErrorBody;
    return new Error(body.error?.message || body.detail || fallback);
  } catch {
    return new Error(fallback);
  }
}

export async function checkAIStatus(
  baseUrl = DEFAULT_AI_BASE_URL,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<AIStatus> {
  let response: Response;
  try {
    response = await fetchImpl(`${normalizeAIBaseUrl(baseUrl)}/api/v1/ai/status`, { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('Local AI is unavailable. Start the LexiWeb backend and Ollama.');
  }
  if (!response.ok) throw await responseError(response);
  const status = await response.json() as Partial<AIStatus>;
  if (typeof status.ollama_connected !== 'boolean'
    || typeof status.model_available !== 'boolean'
    || typeof status.required_model !== 'string'
    || typeof status.message !== 'string') {
    throw new Error('The local AI backend returned an invalid status response.');
  }
  return status as AIStatus;
}

async function streamAI(options: {
  baseUrl?: string;
  path: '/api/v1/ai/simplify' | '/api/v1/ai/summarize';
  text: string;
  parameters: { level: SimplificationLevel } | { format: SummaryFormat; progressive?: boolean };
  signal: AbortSignal;
  onChunk: (text: string) => void;
  onUnit?: (index: number, text: string) => void;
  onProgress?: (message: string) => void;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(
      `${normalizeAIBaseUrl(options.baseUrl ?? DEFAULT_AI_BASE_URL)}${options.path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: options.text, ...options.parameters, stream: true }),
        signal: options.signal,
      }
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('Could not connect to the local LexiWeb backend.');
  }
  if (!response.ok) throw await responseError(response);
  if (!response.body) throw new Error('The local AI backend returned an empty stream.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    let event: AIStreamEvent;
    try {
      event = JSON.parse(line) as AIStreamEvent;
    } catch {
      throw new Error('The local AI backend returned malformed streaming data.');
    }
    if (!event || typeof event !== 'object') throw new Error('The local AI backend returned an invalid stream event.');
    if (event.error) throw new Error(event.error.message || 'Local AI generation failed.');
    if (event.event === 'progress') {
      if (typeof event.message !== 'string') throw new Error('The local AI backend returned an invalid progress event.');
      options.onProgress?.(event.message);
      return;
    }
    if (event.event === 'unit') {
      if (typeof event.index !== 'number' || typeof event.response !== 'string') {
        throw new Error('The local AI backend returned an invalid summary unit.');
      }
      options.onUnit?.(event.index, event.response);
      return;
    }
    if (typeof event.response !== 'string') throw new Error('The local AI backend returned an invalid stream event.');
    if (event.response) options.onChunk(event.response);
    if (event.done) {
      if (event.done_reason === 'length') throw new Error('Generation stopped before it was complete. Try shorter text.');
      completed = true;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    lines.forEach(consume);
    if (done) break;
  }
  if (buffer.trim()) consume(buffer);
  if (!completed) throw new Error('The local AI stream ended before completion.');
}

export function streamSimplification(options: {
  baseUrl?: string; text: string; level: SimplificationLevel; signal: AbortSignal;
  onChunk: (text: string) => void; fetchImpl?: typeof fetch;
}): Promise<void> {
  return streamAI({ ...options, path: '/api/v1/ai/simplify', parameters: { level: options.level } });
}

export function streamSummary(options: {
  baseUrl?: string; text: string; format: SummaryFormat; signal: AbortSignal;
  progressive?: boolean; onChunk: (text: string) => void; onUnit?: (index: number, text: string) => void;
  onProgress: (message: string) => void; fetchImpl?: typeof fetch;
}): Promise<void> {
  return streamAI({
    ...options,
    path: '/api/v1/ai/summarize',
    parameters: { format: options.format, progressive: options.progressive ?? false },
  });
}
