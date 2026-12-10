import { browser } from 'wxt/browser';

import { checkAIStatus, DEFAULT_AI_BASE_URL, normalizeAIBaseUrl, streamSimplification, streamSummary } from './aiClient';
import type { AIProxyEvent, AIProxyMessage } from '../types/ai';

const API_URL_STORAGE_KEY = 'lexiwebAiBaseUrl';
const GENERATION_TIMEOUT_MS = 125_000;
const SUMMARY_TIMEOUT_MS = 610_000;

async function configuredBaseUrl(): Promise<string> {
  const value = (await browser.storage.local.get(API_URL_STORAGE_KEY))[API_URL_STORAGE_KEY];
  return normalizeAIBaseUrl(typeof value === 'string' ? value : DEFAULT_AI_BASE_URL);
}

export function registerAIProxy(): void {
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== 'lexiweb-ai') return;
    let active: { requestId: string; controller: AbortController; timeout: ReturnType<typeof setTimeout> } | null = null;
    const post = (event: AIProxyEvent) => {
      try { port.postMessage(event); } catch { /* The content UI was closed. */ }
    };
    const cancel = (requestId?: string) => {
      if (!active || (requestId && active.requestId !== requestId)) return;
      globalThis.clearTimeout(active.timeout);
      active.controller.abort();
      active = null;
    };
    port.onMessage.addListener((message: AIProxyMessage) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'cancel') return cancel(message.requestId);
      if (message.type !== 'simplify' && message.type !== 'summarize') return;
      cancel();
      const controller = new AbortController();
      const requestId = message.requestId;
      const timeout = globalThis.setTimeout(
        () => controller.abort('timeout'),
        message.type === 'summarize' ? SUMMARY_TIMEOUT_MS : GENERATION_TIMEOUT_MS
      );
      active = { requestId, controller, timeout };
      void (async () => {
        try {
          post({ type: 'state', requestId, state: 'checking' });
          const baseUrl = await configuredBaseUrl();
          const status = await checkAIStatus(baseUrl, fetch, controller.signal);
          if (!status.ollama_connected || !status.model_available) throw new Error(status.message);
          post({ type: 'state', requestId, state: 'generating' });
          if (message.type === 'simplify') {
            await streamSimplification({ baseUrl, text: message.text, level: message.level, signal: controller.signal,
              onChunk: (text) => post({ type: 'chunk', requestId, text }) });
          } else {
            await streamSummary({ baseUrl, text: message.text, format: message.format, signal: controller.signal,
              progressive: message.progressive,
              onChunk: (text) => post({ type: 'chunk', requestId, text }),
              onUnit: (index, text) => post({ type: 'unit', requestId, index, text }),
              onProgress: (message) => post({ type: 'progress', requestId, message }) });
          }
          post({ type: 'done', requestId });
        } catch (error) {
          if (controller.signal.aborted) post({ type: 'cancelled', requestId });
          else post({ type: 'error', requestId, message: error instanceof Error ? error.message : 'Local AI generation failed.' });
        } finally {
          if (active?.requestId === requestId) {
            globalThis.clearTimeout(active.timeout);
            active = null;
          }
        }
      })();
    });
    port.onDisconnect.addListener(() => cancel());
  });
}
