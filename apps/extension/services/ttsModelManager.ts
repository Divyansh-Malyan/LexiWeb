import { browser } from 'wxt/browser';

import type { TtsModelRequest, TtsModelState } from '../types/ttsModel';

export const TTS_MODEL_STATE_KEY = 'lexiwebTtsModelState';
export const TTS_MODEL_COMMAND_KEY = 'lexiwebTtsModelCommand';
export const TTS_SETUP_COMMAND_KEY = 'lexiwebTtsSetupCommand';
export const TTS_SETUP_EVENT_KEY = 'lexiwebTtsSetupEvent';

export const DEFAULT_TTS_MODEL_STATE: TtsModelState = {
  lifecycle: 'CHECKING',
  stage: 'Checking installed assets',
  downloadedBytes: 0,
  totalBytes: null,
  percent: null,
  storageBytes: 0,
  modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  version: 'v1.0',
  precision: 'fp32-webgpu/q8-wasm',
  voices: ['af_heart', 'am_michael'],
  error: '',
  operationId: null,
  updatedAt: 0,
};

async function send(request: TtsModelRequest): Promise<TtsModelState> {
  try {
    const response = await browser.runtime.sendMessage(request) as TtsModelState | undefined;
    if (response?.lifecycle) return { ...DEFAULT_TTS_MODEL_STATE, ...response };
  } catch {
    // Fall back to the persisted command path if the service worker is restarting.
  }
  await browser.storage.local.set({
    [TTS_MODEL_COMMAND_KEY]: { id: crypto.randomUUID(), request, createdAt: Date.now() },
  });
  await browser.alarms.create('lexiweb-tts-model-command', { when: Date.now() + 10 });
  const record = await browser.storage.local.get(TTS_MODEL_STATE_KEY);
  return {
    ...DEFAULT_TTS_MODEL_STATE,
    ...(record[TTS_MODEL_STATE_KEY] as Partial<TtsModelState> | undefined),
  };
}

export const getTtsModelState = () => send({ type: 'LEXIWEB_TTS_MODEL_GET' });
export const installTtsModel = () => send({ type: 'LEXIWEB_TTS_MODEL_INSTALL' });
export const cancelTtsModelInstall = () => send({ type: 'LEXIWEB_TTS_MODEL_CANCEL' });
export const removeTtsModel = () => send({ type: 'LEXIWEB_TTS_MODEL_REMOVE' });

export function subscribeTtsModelState(listener: (state: TtsModelState) => void): () => void {
  const handleChange: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area !== 'local') return;
    const value = changes[TTS_MODEL_STATE_KEY]?.newValue as TtsModelState | undefined;
    if (value) listener(value);
  };
  browser.storage.onChanged.addListener(handleChange);
  return () => browser.storage.onChanged.removeListener(handleChange);
}
