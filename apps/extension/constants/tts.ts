import type { NarrationPreferences } from '../types/tts';

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export const DEFAULT_NARRATION_PREFERENCES: NarrationPreferences = {
  provider: 'kokoro',
  voice: 'af_heart',
  playbackRate: 1,
  volume: 0.8,
  highlightEnabled: true,
  autoScrollEnabled: false,
  sentencePauseMs: 300,
  paragraphPauseMs: 650,
  headingPauseMs: 900,
  smartAbbreviations: true,
  skipCitations: true,
};

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export const KOKORO_VOICES = [
  ['af_heart', 'Heart', 'American', 'Female', true],
  ['am_michael', 'Michael', 'American', 'Male', true],
] as const;

export type KokoroVoiceId = typeof KOKORO_VOICES[number][0];
