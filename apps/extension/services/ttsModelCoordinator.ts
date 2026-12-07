import { browser } from 'wxt/browser';

import {
  DEFAULT_TTS_MODEL_STATE,
  TTS_MODEL_COMMAND_KEY,
  TTS_MODEL_STATE_KEY,
  TTS_SETUP_EVENT_KEY,
} from './ttsModelManager';
import type { TtsModelRequest, TtsModelState } from '../types/ttsModel';

const MODEL_CACHE = 'transformers-cache';
const VOICE_CACHE = 'kokoro-voices';
const REQUIRED_VOICES = ['af_heart', 'am_michael'] as const;
const STALL_TIMEOUT_MS = 120_000;

interface StoredCommand { request?: TtsModelRequest }
interface SetupProgress {
  file?: string;
  aggregateLoaded?: number;
  aggregateTotal?: number | null;
}
interface OffscreenApi {
  hasDocument(): Promise<boolean>;
  createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
  closeDocument(): Promise<void>;
}

let activeOperation: string | null = null;
let commandQueue = Promise.resolve();

// MV3 wake-up listeners must be registered while the worker script evaluates.
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[TTS_MODEL_COMMAND_KEY] || changes[TTS_SETUP_EVENT_KEY]) queueStoredCommands();
});
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'lexiweb-tts-model-command') queueStoredCommands();
});
browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isModelRequest(message)) return undefined;
  void handleRequest(message).then(sendResponse, (error: unknown) => sendResponse(errorState(error)));
  return true;
});

function queueStoredCommands() {
  commandQueue = commandQueue.catch(() => {}).then(processStoredCommands);
}

async function processStoredCommands(): Promise<void> {
  const records = await browser.storage.local.get([TTS_MODEL_COMMAND_KEY, TTS_SETUP_EVENT_KEY]);
  for (const key of [TTS_MODEL_COMMAND_KEY, TTS_SETUP_EVENT_KEY]) {
    const command = records[key] as StoredCommand | undefined;
    if (!command?.request || !isModelRequest(command.request)) continue;
    await handleRequest(command.request);
    await browser.storage.local.remove(key);
  }
}

async function handleRequest(request: TtsModelRequest): Promise<TtsModelState> {
  switch (request.type) {
    case 'LEXIWEB_TTS_MODEL_GET': return reconcile();
    case 'LEXIWEB_TTS_MODEL_INSTALL': return install();
    case 'LEXIWEB_TTS_MODEL_CANCEL': return cancel();
    case 'LEXIWEB_TTS_MODEL_REMOVE': return remove();
    case 'LEXIWEB_TTS_MODEL_PROGRESS': return updateProgress(request.operationId, request.progress);
    case 'LEXIWEB_TTS_MODEL_COMPLETE': return complete(request.operationId);
    case 'LEXIWEB_TTS_MODEL_FAILED': return fail(request.operationId, request.error);
  }
}

async function storedState(): Promise<TtsModelState> {
  const value = await browser.storage.local.get(TTS_MODEL_STATE_KEY);
  return { ...DEFAULT_TTS_MODEL_STATE, ...(value[TTS_MODEL_STATE_KEY] as Partial<TtsModelState> | undefined) };
}
async function save(state: TtsModelState): Promise<TtsModelState> {
  const updated = { ...state, updatedAt: Date.now() };
  await browser.storage.local.set({ [TTS_MODEL_STATE_KEY]: updated });
  return updated;
}

async function inspectCaches(): Promise<{ valid: boolean; bytes: number }> {
  let bytes = 0;
  const modelCache = await caches.open(MODEL_CACHE);
  const modelFiles = new Set<string>();
  for (const request of await modelCache.keys()) {
    const response = await modelCache.match(request);
    if (!response) continue;
    bytes += Number(response.headers.get('content-length')) || (await response.clone().blob()).size;
    modelFiles.add(new URL(request.url).pathname.split('/').pop() ?? '');
  }
  const voiceCache = await caches.open(VOICE_CACHE);
  const voices = new Set<string>();
  for (const request of await voiceCache.keys()) {
    const response = await voiceCache.match(request);
    if (!response) continue;
    bytes += Number(response.headers.get('content-length')) || (await response.clone().blob()).size;
    for (const voice of REQUIRED_VOICES) if (request.url.endsWith(`/voices/${voice}.bin`)) voices.add(voice);
  }
  return {
    valid: [...modelFiles].some((file) => file.endsWith('.onnx'))
      && modelFiles.has('config.json')
      && (modelFiles.has('tokenizer.json') || modelFiles.has('tokenizer_config.json'))
      && REQUIRED_VOICES.every((voice) => voices.has(voice)),
    bytes,
  };
}

async function reconcile(): Promise<TtsModelState> {
  const current = await storedState();
  if (current.lifecycle === 'DOWNLOADING' && current.operationId) {
    if (Date.now() - current.updatedAt <= STALL_TIMEOUT_MS) {
      activeOperation = current.operationId;
      return current;
    }
    activeOperation = null;
    return save({ ...current, lifecycle: 'ERROR', stage: 'Setup interrupted', operationId: null, error: 'Setup stopped responding. Retry to reuse valid cached assets.' });
  }
  const cache = await inspectCaches();
  return save({ ...current, lifecycle: cache.valid ? 'INSTALLED' : 'NOT_INSTALLED', stage: cache.valid ? 'AI narration installed' : 'Setup required', storageBytes: cache.bytes, operationId: null, error: '' });
}

async function ensureOffscreen(): Promise<void> {
  const offscreen = (globalThis as typeof globalThis & { chrome?: { offscreen?: OffscreenApi } }).chrome?.offscreen;
  if (!offscreen) throw new Error('This browser does not support extension offscreen documents.');
  if (!await offscreen.hasDocument()) await offscreen.createDocument({
    url: 'tts-setup.html', reasons: ['WORKERS'], justification: 'Download optional local AI narration assets after the initiating UI closes.',
  });
}

async function install(): Promise<TtsModelState> {
  const current = await storedState();
  if (activeOperation || ['CHECKING', 'DOWNLOADING', 'VERIFYING'].includes(current.lifecycle) && current.operationId) return current;
  const checking = await save({ ...current, lifecycle: 'CHECKING', stage: 'Checking compatibility', error: '' });
  const cache = await inspectCaches();
  if (cache.valid) return save({ ...checking, lifecycle: 'INSTALLED', stage: 'AI narration installed', storageBytes: cache.bytes, operationId: null });
  const operationId = crypto.randomUUID();
  activeOperation = operationId;
  const downloading = await save({ ...checking, lifecycle: 'DOWNLOADING', stage: 'Downloading model and supporting assets', operationId, storageBytes: cache.bytes, downloadedBytes: 0, totalBytes: null, percent: null });
  try {
    await ensureOffscreen();
    await browser.runtime.sendMessage({ type: 'LEXIWEB_TTS_SETUP_START', operationId });
    return downloading;
  } catch (error) {
    activeOperation = null;
    return save({ ...downloading, lifecycle: 'ERROR', stage: 'Setup could not start', operationId: null, error: error instanceof Error ? error.message : 'Setup could not start.' });
  }
}

async function updateProgress(operationId: string, raw: unknown): Promise<TtsModelState> {
  const current = await storedState();
  if (current.operationId !== operationId) return current;
  activeOperation = operationId;
  const progress = raw && typeof raw === 'object' ? raw as SetupProgress : {};
  const downloadedBytes = progress.aggregateLoaded ?? current.downloadedBytes;
  const totalBytes = progress.aggregateTotal ?? current.totalBytes;
  return save({ ...current, lifecycle: 'DOWNLOADING', stage: progress.file?.includes('/voices/') ? 'Preparing voices' : 'Downloading model and supporting assets', downloadedBytes, totalBytes, percent: totalBytes ? Math.min(100, downloadedBytes / totalBytes * 100) : null });
}

async function complete(operationId: string): Promise<TtsModelState> {
  const current = await storedState();
  if (current.operationId !== operationId) {
    if (current.stage === 'AI narration removed' || current.lifecycle === 'REMOVING') await deleteCaches();
    return current;
  }
  await save({ ...current, lifecycle: 'VERIFYING', stage: 'Verifying installation' });
  activeOperation = null;
  const cache = await inspectCaches();
  return cache.valid
    ? save({ ...current, lifecycle: 'INSTALLED', stage: 'AI narration installed', downloadedBytes: cache.bytes, totalBytes: cache.bytes, percent: 100, storageBytes: cache.bytes, operationId: null, error: '' })
    : save({ ...current, lifecycle: 'ERROR', stage: 'Installation verification failed', storageBytes: cache.bytes, operationId: null, error: 'Required model or voice assets are missing.' });
}
async function fail(operationId: string, error: string): Promise<TtsModelState> {
  const current = await storedState();
  if (current.operationId !== operationId) return current;
  activeOperation = null;
  return save({ ...current, lifecycle: 'ERROR', stage: 'Setup failed', operationId: null, error });
}
async function cancel(): Promise<TtsModelState> {
  activeOperation = null;
  await closeOffscreen();
  return save({ ...(await storedState()), lifecycle: 'NOT_INSTALLED', stage: 'Setup cancelled', operationId: null, error: '' });
}
async function remove(): Promise<TtsModelState> {
  activeOperation = null;
  const removing = await save({ ...DEFAULT_TTS_MODEL_STATE, lifecycle: 'REMOVING', stage: 'Removing AI narration' });
  await browser.runtime.sendMessage({ type: 'LEXIWEB_NARRATION_STOP_ALL' }).catch(() => {});
  await closeOffscreen();
  await deleteCaches();
  return save({ ...removing, lifecycle: 'NOT_INSTALLED', stage: 'AI narration removed', storageBytes: 0 });
}
async function deleteCaches() { await Promise.all([caches.delete(MODEL_CACHE), caches.delete(VOICE_CACHE)]); }
async function closeOffscreen() {
  const offscreen = (globalThis as typeof globalThis & { chrome?: { offscreen?: OffscreenApi } }).chrome?.offscreen;
  if (offscreen && await offscreen.hasDocument()) await offscreen.closeDocument();
}
function errorState(error: unknown): TtsModelState { return { ...DEFAULT_TTS_MODEL_STATE, lifecycle: 'ERROR', stage: 'Model manager error', error: error instanceof Error ? error.message : 'Model manager failed.', updatedAt: Date.now() }; }
function isModelRequest(value: unknown): value is TtsModelRequest { return Boolean(value && typeof value === 'object' && 'type' in value && typeof value.type === 'string' && value.type.startsWith('LEXIWEB_TTS_MODEL_')); }
