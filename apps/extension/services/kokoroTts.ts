import type { KokoroTTS } from 'kokoro-js';

import { KOKORO_MODEL_ID } from '../constants/tts';
import type { GeneratedSpeech, KokoroMetrics, TtsBackend, TtsLoadProgress } from '../types/tts';

import ortModuleUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import ortWasmUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';

type KokoroInstance = Awaited<ReturnType<typeof KokoroTTS.from_pretrained>>;

let instance: KokoroInstance | null = null;
let backend: TtsBackend | null = null;
let initialization: Promise<KokoroInstance> | null = null;
let generationQueue = Promise.resolve();
let metrics: KokoroMetrics = { initializationMs: 0, initializationKind: 'cold' };

export function getKokoroBackend(): TtsBackend | null {
  return backend;
}

export function getKokoroMetrics(): KokoroMetrics {
  return { ...metrics };
}

export async function initializeKokoro(
  onProgress?: (progress: TtsLoadProgress) => void
): Promise<KokoroInstance> {
  if (instance) return instance;
  if (initialization) return initialization;

  initialization = (async () => {
    const initializationStarted = performance.now();
    const modelCache = await caches.open('transformers-cache');
    const cached = (await modelCache.keys()).length > 0;
    const module = await import('kokoro-js');
    module.env.wasmPaths = { mjs: ortModuleUrl, wasm: ortWasmUrl };
    const attempts = 'gpu' in navigator
      ? [
          { device: 'webgpu' as const, dtype: 'fp32' as const, backend: 'webgpu-fp32' as const },
          { device: 'wasm' as const, dtype: 'q8' as const, backend: 'wasm-q8' as const },
        ]
      : [{ device: 'wasm' as const, dtype: 'q8' as const, backend: 'wasm-q8' as const }];
    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        onProgress?.({ status: `Initializing ${attempt.backend}` });
        const loaded = await module.KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          device: attempt.device,
          dtype: attempt.dtype,
          progress_callback: (value) => onProgress?.(value as TtsLoadProgress),
        });
        instance = loaded;
        backend = attempt.backend;
        metrics = {
          initializationMs: performance.now() - initializationStarted,
          initializationKind: cached ? 'warm' : 'cold',
        };
        return loaded;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Kokoro initialization failed.');
  })().finally(() => { initialization = null; });
  return initialization;
}

export async function generateKokoroSpeech(
  text: string,
  voice: string,
  onProgress?: (progress: TtsLoadProgress) => void,
  shouldGenerate: () => boolean = () => true
): Promise<GeneratedSpeech> {
  let resolveResult: (value: GeneratedSpeech) => void = () => {};
  let rejectResult: (reason?: unknown) => void = () => {};
  const result = new Promise<GeneratedSpeech>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  generationQueue = generationQueue.catch(() => {}).then(async () => {
    try {
      if (!shouldGenerate()) throw new DOMException('Stale narration generation', 'AbortError');
      const model = await initializeKokoro(onProgress);
      if (!shouldGenerate()) throw new DOMException('Stale narration generation', 'AbortError');
      const startedAt = performance.now();
      const audio = await model.generate(text, { voice: voice as 'af_heart' });
      resolveResult({
        samples: audio.audio,
        sampleRate: audio.sampling_rate,
        generationMs: performance.now() - startedAt,
      });
    } catch (error) {
      rejectResult(error);
    }
  });
  return result;
}

export async function getTtsCacheSize(): Promise<number> {
  let total = 0;
  for (const cacheName of ['transformers-cache', 'kokoro-voices']) {
    const cache = await caches.open(cacheName);
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (response) total += (await response.clone().blob()).size;
    }
  }
  return total;
}

export async function clearTtsCaches(): Promise<void> {
  await releaseKokoro();
  await Promise.all([
    caches.delete('transformers-cache'),
    caches.delete('kokoro-voices'),
  ]);
}

export async function releaseKokoro(): Promise<void> {
  const current = instance;
  instance = null;
  backend = null;
  initialization = null;
  metrics = { initializationMs: 0, initializationKind: 'cold' };
  if (current) await current.model.dispose();
}
