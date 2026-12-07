export type TtsProviderId = 'kokoro' | 'system';
export type TtsBackend = 'webgpu-fp32' | 'wasm-q8' | 'system';
export type NarrationStatus =
  | 'idle'
  | 'downloading'
  | 'initializing'
  | 'generating'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export interface NarrationPreferences {
  provider: TtsProviderId;
  voice: string;
  playbackRate: number;
  volume: number;
  highlightEnabled: boolean;
  autoScrollEnabled: boolean;
  sentencePauseMs: number;
  paragraphPauseMs: number;
  headingPauseMs: number;
  smartAbbreviations: boolean;
  skipCitations: boolean;
}

export interface SpeechChunk {
  id: string;
  text: string;
  element: HTMLElement | null;
  passageId: string;
  mode: 'article' | 'selection';
  sourceRange?: Range;
  boundary: 'sentence' | 'paragraph' | 'heading' | 'list';
}

export interface GeneratedSpeech {
  samples: Float32Array;
  sampleRate: number;
  generationMs: number;
}

export interface TtsLoadProgress {
  status: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

export interface KokoroMetrics {
  initializationMs: number;
  initializationKind: 'cold' | 'warm';
}
