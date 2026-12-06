export type TtsModelLifecycle =
  | 'NOT_INSTALLED'
  | 'CHECKING'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'INSTALLED'
  | 'INITIALIZING'
  | 'READY'
  | 'REMOVING'
  | 'ERROR';

export interface TtsModelState {
  lifecycle: TtsModelLifecycle;
  stage: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  storageBytes: number;
  modelId: string;
  version: string;
  precision: 'fp32-webgpu/q8-wasm';
  voices: readonly ['af_heart', 'am_michael'];
  error: string;
  operationId: string | null;
  updatedAt: number;
}

export type TtsModelRequest =
  | { type: 'LEXIWEB_TTS_MODEL_GET' }
  | { type: 'LEXIWEB_TTS_MODEL_INSTALL' }
  | { type: 'LEXIWEB_TTS_MODEL_CANCEL' }
  | { type: 'LEXIWEB_TTS_MODEL_REMOVE' }
  | { type: 'LEXIWEB_TTS_MODEL_PROGRESS'; operationId: string; progress: unknown }
  | { type: 'LEXIWEB_TTS_MODEL_COMPLETE'; operationId: string }
  | { type: 'LEXIWEB_TTS_MODEL_FAILED'; operationId: string; error: string };
