import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { browser } from 'wxt/browser';

import { KOKORO_VOICES, PLAYBACK_RATES } from '../constants/tts';
import {
  generateKokoroSpeech,
  getKokoroBackend,
  getKokoroMetrics,
  releaseKokoro,
} from '../services/kokoroTts';
import {
  cancelTtsModelInstall,
  getTtsModelState,
  installTtsModel,
  removeTtsModel,
  subscribeTtsModelState,
  DEFAULT_TTS_MODEL_STATE,
} from '../services/ttsModelManager';
import { getNarrationPreferences, saveNarrationPreferences } from '../services/ttsStorage';
import {
  collectArticleSpeechChunks,
  createSelectionChunk,
} from '../services/ttsText';
import type {
  GeneratedSpeech,
  NarrationPreferences,
  NarrationStatus,
  SpeechChunk,
  TtsLoadProgress,
} from '../types/tts';
import { DEFAULT_NARRATION_PREFERENCES } from '../constants/tts';
import type { TtsModelState } from '../types/ttsModel';

interface ReaderNarrationProps {
  article: HTMLElement | null;
  articleTitle?: string;
  autoStart?: boolean;
}

interface CachedAudio {
  url: string;
  duration: number;
  generationMs: number;
  bytes: number;
}

const TARGET_BUFFER_SECONDS = 30;
const MAX_BUFFER_SECONDS = 60;

function createWaveUrl(generated: GeneratedSpeech): string {
  const { samples, sampleRate } = generated;
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function addBoundaryPause(
  generated: GeneratedSpeech,
  chunk: SpeechChunk,
  preferences: NarrationPreferences
): GeneratedSpeech {
  const targetMs = chunk.boundary === 'heading'
    ? preferences.headingPauseMs
    : chunk.boundary === 'paragraph'
      ? preferences.paragraphPauseMs
      : chunk.boundary === 'list' ? Math.min(400, preferences.paragraphPauseMs) : preferences.sentencePauseMs;
  let trailingSamples = 0;
  for (let index = generated.samples.length - 1; index >= 0; index -= 1) {
    if (Math.abs(generated.samples[index] ?? 0) > 0.002) break;
    trailingSamples += 1;
  }
  const existingMs = trailingSamples / generated.sampleRate * 1000;
  const additionalSamples = Math.max(0, Math.round((targetMs - existingMs) * generated.sampleRate / 1000));
  if (additionalSamples === 0) return generated;
  const samples = new Float32Array(generated.samples.length + additionalSamples);
  samples.set(generated.samples);
  return { ...generated, samples };
}

export default function ReaderNarration({ article, articleTitle = 'Current article', autoStart = false }: ReaderNarrationProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [preferences, setPreferences] = useState<NarrationPreferences>({
    ...DEFAULT_NARRATION_PREFERENCES,
  });
  const [status, setStatus] = useState<NarrationStatus>('idle');
  const [statusDetail, setStatusDetail] = useState('Model downloads only when you press play.');
  const [error, setError] = useState('');
  const [chunks, setChunks] = useState<SpeechChunk[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [modelState, setModelState] = useState<TtsModelState>(DEFAULT_TTS_MODEL_STATE);
  const [selectionAvailable, setSelectionAvailable] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const cache = useRef(new Map<number, CachedAudio>());
  const pending = useRef(new Map<number, Promise<CachedAudio>>());
  const chunksRef = useRef<SpeechChunk[]>([]);
  const indexRef = useRef(0);
  const preferencesRef = useRef(preferences);
  const generationToken = useRef(0);
  const previewUrl = useRef<string | null>(null);
  const autoStarted = useRef(false);
  const playerId = useRef(crypto.randomUUID());
  const narrationChannel = useRef<BroadcastChannel | null>(null);
  const sessionStartedAt = useRef(0);
  const firstAudibleAt = useRef(0);
  const generationLatencies = useRef<number[]>([]);
  const [underruns, setUnderruns] = useState(0);
  const [, setBufferRevision] = useState(0);
  const playbackDetail = useRef('');

  useEffect(() => {
    void getNarrationPreferences().then((saved) => {
      preferencesRef.current = saved;
      setPreferences(saved);
    });
    void getTtsModelState().then(setModelState).catch(() => {});
    return subscribeTtsModelState(setModelState);
  }, []);

  useEffect(() => {
    const handleMessage = (message: unknown) => {
      if (message && typeof message === 'object' && 'type' in message && message.type === 'LEXIWEB_NARRATION_STOP_ALL') {
        stop();
        clearGeneratedAudio();
      }
      return undefined;
    };
    browser.runtime.onMessage.addListener(handleMessage);
    return () => browser.runtime.onMessage.removeListener(handleMessage);
  }, []);

  useEffect(() => {
    const channel = new BroadcastChannel('lexiweb-narration');
    narrationChannel.current = channel;
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const value = event.data;
      if (!value || typeof value !== 'object' || !('playerId' in value)) return;
      if (value.playerId !== playerId.current) stop();
    };
    const handlePageHide = () => void releaseKokoro();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      channel.close();
      narrationChannel.current = null;
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  useEffect(() => {
    const element = new Audio();
    element.preload = 'auto';
    element.className = 'narration-audio-output';
    element.setAttribute('aria-hidden', 'true');
    document.body.append(element);
    audio.current = element;
    const handleTime = () => {
      setElapsed(element.currentTime);
      setDuration(Number.isFinite(element.duration) ? element.duration : 0);
    };
    const handleEnded = () => {
      const nextIndex = indexRef.current + 1;
      if (nextIndex < chunksRef.current.length && !cache.current.has(nextIndex)) {
        setUnderruns((value) => value + 1);
      }
      void playIndex(nextIndex);
    };
    const handlePlaying = () => {
      if (firstAudibleAt.current === 0) firstAudibleAt.current = performance.now();
      highlight(indexRef.current);
      setStatus('playing');
      setStatusDetail(playbackDetail.current);
    };
    const handleError = () => {
      setError('The generated audio could not be played.');
      setStatus('error');
    };
    element.addEventListener('timeupdate', handleTime);
    element.addEventListener('loadedmetadata', handleTime);
    element.addEventListener('ended', handleEnded);
    element.addEventListener('playing', handlePlaying);
    element.addEventListener('error', handleError);
    return () => {
      element.pause();
      element.removeAttribute('src');
      element.load();
      element.remove();
      element.removeEventListener('timeupdate', handleTime);
      element.removeEventListener('loadedmetadata', handleTime);
      element.removeEventListener('ended', handleEnded);
      element.removeEventListener('playing', handlePlaying);
      element.removeEventListener('error', handleError);
      for (const value of cache.current.values()) URL.revokeObjectURL(value.url);
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      cache.current.clear();
      generationToken.current += 1;
      article?.querySelectorAll('.narration-active').forEach((value) => value.classList.remove('narration-active'));
    };
  }, [article]);

  useEffect(() => {
    if (!article || !autoStart || autoStarted.current || !article.innerText.trim()) return;
    autoStarted.current = true;
    start();
  }, [article, autoStart]);

  useEffect(() => {
    const handleSelection = () => {
      const selection = window.getSelection();
      setSelectionAvailable(Boolean(selection && article?.contains(selection.anchorNode) && selection.toString().trim().length > 1));
    };
    document.addEventListener('selectionchange', handleSelection);
    return () => document.removeEventListener('selectionchange', handleSelection);
  }, [article]);

  function updatePreferences(updated: NarrationPreferences) {
    preferencesRef.current = updated;
    setPreferences(updated);
    if (audio.current) {
      audio.current.playbackRate = updated.playbackRate;
      audio.current.preservesPitch = true;
      audio.current.volume = updated.volume;
    }
    void saveNarrationPreferences(updated);
  }

  function reportProgress(progress: TtsLoadProgress) {
    setStatus(progress.status === 'progress' ? 'downloading' : 'initializing');
    const amount = typeof progress.progress === 'number' ? ` ${progress.progress.toFixed(1)}%` : '';
    setStatusDetail(`${progress.status}${amount}${progress.file ? ` · ${progress.file}` : ''}`);
  }

  function clearGeneratedAudio() {
    generationToken.current += 1;
    pending.current.clear();
    for (const value of cache.current.values()) URL.revokeObjectURL(value.url);
    cache.current.clear();
    generationLatencies.current = [];
  }

  function bufferedPlaybackSeconds(fromIndex = indexRef.current): number {
    let seconds = 0;
    for (let index = fromIndex; index < chunksRef.current.length; index += 1) {
      const value = cache.current.get(index);
      if (!value) break;
      seconds += value.duration / preferencesRef.current.playbackRate;
    }
    return seconds;
  }

  function trimAudioCache(current: number) {
    for (const [index, value] of cache.current) {
      if (index < current - 1) {
        URL.revokeObjectURL(value.url);
        cache.current.delete(index);
      }
    }
    let generatedSeconds = [...cache.current.values()].reduce((sum, value) => sum + value.duration, 0);
    for (const index of [...cache.current.keys()].sort((a, b) => b - a)) {
      if (generatedSeconds <= MAX_BUFFER_SECONDS || index <= current + 1) break;
      const value = cache.current.get(index);
      if (!value) continue;
      generatedSeconds -= value.duration;
      URL.revokeObjectURL(value.url);
      cache.current.delete(index);
    }
  }

  async function ensureAudio(index: number, token: number): Promise<CachedAudio> {
    const existing = cache.current.get(index);
    if (existing) return existing;
    const existingPending = pending.current.get(index);
    if (existingPending) return existingPending;
    const chunk = chunksRef.current[index];
    if (!chunk) throw new Error('Narration passage is unavailable.');
    const promise = generateKokoroSpeech(chunk.text, preferencesRef.current.voice, reportProgress)
      .then((generated) => {
        if (token !== generationToken.current) throw new Error('Narration changed.');
        const prepared = addBoundaryPause(generated, chunk, preferencesRef.current);
        const value = {
          url: createWaveUrl(prepared),
          duration: prepared.samples.length / prepared.sampleRate,
          generationMs: generated.generationMs,
          bytes: prepared.samples.byteLength,
        };
        generationLatencies.current.push(generated.generationMs);
        cache.current.set(index, value);
        trimAudioCache(indexRef.current);
        setBufferRevision((revision) => revision + 1);
        return value;
      })
      .finally(() => pending.current.delete(index));
    pending.current.set(index, promise);
    return promise;
  }

  async function fillBuffer(startIndex: number, token: number): Promise<void> {
    let index = startIndex;
    while (
      token === generationToken.current
      && index < chunksRef.current.length
      && bufferedPlaybackSeconds(indexRef.current) < TARGET_BUFFER_SECONDS
    ) {
      await ensureAudio(index, token);
      index += 1;
    }
  }

  function highlight(index: number) {
    article?.querySelectorAll('.narration-active').forEach((value) => value.classList.remove('narration-active'));
    const element = chunksRef.current[index]?.element;
    if (!element || !preferencesRef.current.highlightEnabled) return;
    element.classList.add('narration-active');
    if (preferencesRef.current.autoScrollEnabled) {
      const toolbar = document.querySelector<HTMLElement>('.reader-toolbar');
      const player = document.querySelector<HTMLElement>('.narration-player');
      const topInset = (toolbar?.getBoundingClientRect().height ?? 0) + 20;
      const bottomInset = (player?.getBoundingClientRect().height ?? 0) + 20;
      const availableHeight = Math.max(0, window.innerHeight - topInset - bottomInset);
      const target = window.scrollY + element.getBoundingClientRect().top
        - topInset - Math.max(0, (availableHeight - element.offsetHeight) / 2);
      window.scrollTo({
        top: Math.max(0, target),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
  }

  async function playIndex(index: number) {
    if (index < 0 || index >= chunksRef.current.length) {
      setStatus('completed');
      setStatusDetail('Narration complete.');
      return;
    }
    const token = generationToken.current;
    indexRef.current = index;
    setCurrentIndex(index);
    setError('');
    setStatus(cache.current.has(index) ? 'buffering' : 'generating');
    if (preferencesRef.current.provider === 'system') {
      const localVoice = speechSynthesis.getVoices().find((voice) => voice.localService && /^en(?:-|_)/i.test(voice.lang));
      if (!localVoice) {
        setError('No local English system voice is available. Select Kokoro neural narration.');
        setStatus('error');
        return;
      }
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(chunksRef.current[index]?.text ?? '');
      utterance.voice = localVoice;
      utterance.rate = preferencesRef.current.playbackRate;
      utterance.volume = preferencesRef.current.volume;
      utterance.onstart = () => {
        if (token !== generationToken.current) return;
        highlight(index);
        setStatus('playing');
        setStatusDetail(`System narration · ${localVoice.name} · local voice`);
      };
      utterance.onend = () => {
        if (token === generationToken.current) void playIndex(index + 1);
      };
      utterance.onerror = () => {
        setStatus('error');
        setError('Local system narration failed.');
      };
      speechSynthesis.speak(utterance);
      return;
    }
    try {
      const generated = await ensureAudio(index, token);
      if (token !== generationToken.current || !audio.current) return;
      audio.current.src = generated.url;
      audio.current.load();
      audio.current.playbackRate = preferencesRef.current.playbackRate;
      audio.current.preservesPitch = true;
      audio.current.volume = preferencesRef.current.volume;
      const rtf = generated.duration > 0 ? generated.generationMs / 1000 / generated.duration : 0;
      playbackDetail.current = `${getKokoroBackend() ?? 'Kokoro'} · ${generated.duration.toFixed(1)}s audio · RTF ${rtf.toFixed(2)}`;
      void audio.current.play().catch((playbackError: unknown) => {
        if (token !== generationToken.current) return;
        setError(playbackError instanceof Error ? playbackError.message : 'Generated audio could not start.');
        setStatus('error');
      });
      void fillBuffer(index + 1, token).catch(() => {});
    } catch (caught) {
      if (token !== generationToken.current) return;
      setError(caught instanceof Error ? caught.message : 'Narration generation failed.');
      setStatus('error');
    }
  }

  function start(chunksToRead?: SpeechChunk[]) {
    if (!article) return;
    if (!['INSTALLED', 'READY'].includes(modelState.lifecycle)) {
      setOpen(true);
      setExpanded(true);
      setError('Install AI narration before starting Kokoro playback.');
      return;
    }
    const nextChunks = chunksToRead ?? collectArticleSpeechChunks(article, preferencesRef.current);
    if (nextChunks.length === 0) {
      setError('No readable article passages were found.');
      return;
    }
    narrationChannel.current?.postMessage({ playerId: playerId.current });
    audio.current?.pause();
    clearGeneratedAudio();
    chunksRef.current = nextChunks;
    setChunks(nextChunks);
    indexRef.current = 0;
    setCurrentIndex(0);
    sessionStartedAt.current = performance.now();
    firstAudibleAt.current = 0;
    setUnderruns(0);
    setOpen(true);
    void playIndex(0);
  }

  function readSelection() {
    const selection = window.getSelection();
    if (!selection) return;
    const chunk = createSelectionChunk(selection, preferencesRef.current);
    if (chunk) start([chunk]);
  }

  function togglePlayback() {
    if (preferencesRef.current.provider === 'system') {
      if (speechSynthesis.paused) {
        speechSynthesis.resume();
        setStatus('playing');
      } else if (speechSynthesis.speaking) {
        speechSynthesis.pause();
        setStatus('paused');
      } else {
        start();
      }
      return;
    }
    const element = audio.current;
    if (!element || chunksRef.current.length === 0) {
      start();
      return;
    }
    if (element.paused) {
      void element.play().then(() => setStatus('playing'));
    } else {
      element.pause();
      setStatus('paused');
    }
  }

  function stop() {
    generationToken.current += 1;
    audio.current?.pause();
    speechSynthesis.cancel();
    if (audio.current) audio.current.currentTime = 0;
    setStatus('stopped');
    setElapsed(0);
    article?.querySelectorAll('.narration-active').forEach((value) => value.classList.remove('narration-active'));
  }

  function closePlayer() {
    stop();
    setExpanded(false);
    setOpen(false);
  }

  async function previewVoice() {
    if (!['INSTALLED', 'READY'].includes(modelState.lifecycle)) {
      setError('Install AI narration before previewing a voice.');
      return;
    }
    narrationChannel.current?.postMessage({ playerId: playerId.current });
    stop();
    setError('');
    setStatus('generating');
    try {
      const generated = await generateKokoroSpeech(
        'Welcome to LexiWeb. This is your local neural narrator.',
        preferencesRef.current.voice,
        reportProgress
      );
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = createWaveUrl(generated);
      if (!audio.current) return;
      audio.current.src = previewUrl.current;
      audio.current.playbackRate = preferencesRef.current.playbackRate;
      audio.current.volume = preferencesRef.current.volume;
      await audio.current.play();
      setStatus('playing');
      setStatusDetail(`Voice preview · ${getKokoroBackend() ?? 'Kokoro'}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Voice preview failed.');
      setStatus('error');
    }
  }

  async function handleRemoveModel() {
    if (!window.confirm('Remove the downloaded Kokoro model and both narrator voices?')) return;
    stop();
    clearGeneratedAudio();
    await releaseKokoro();
    setModelState(await removeTtsModel());
    setStatus('idle');
    setStatusDetail('AI narration model removed.');
  }

  function resetNarrationTuning() {
    stop();
    clearGeneratedAudio();
    updatePreferences({
      ...preferencesRef.current,
      sentencePauseMs: DEFAULT_NARRATION_PREFERENCES.sentencePauseMs,
      paragraphPauseMs: DEFAULT_NARRATION_PREFERENCES.paragraphPauseMs,
      headingPauseMs: DEFAULT_NARRATION_PREFERENCES.headingPauseMs,
      smartAbbreviations: DEFAULT_NARRATION_PREFERENCES.smartAbbreviations,
      skipCitations: DEFAULT_NARRATION_PREFERENCES.skipCitations,
    });
  }

  function updateNarrationTuning(updated: NarrationPreferences) {
    stop();
    clearGeneratedAudio();
    updatePreferences(updated);
  }

  const selectedVoice = KOKORO_VOICES.find((voice) => voice[0] === preferences.voice);
  const passageProgress = chunks.length > 0 ? currentIndex / chunks.length : 0;
  const audioProgress = duration > 0 ? Math.min(1, elapsed / duration) / chunks.length : 0;
  const progress = Math.min(100, (passageProgress + audioProgress) * 100);
  const needsStart = chunks.length === 0 || ['idle', 'stopped', 'completed', 'error'].includes(status);
  const providerLabel = preferences.provider === 'kokoro'
    ? `Kokoro neural · ${getKokoroBackend() ?? 'not initialized'}`
    : 'Local system voice';
  const toolbarLabel: Record<TtsModelState['lifecycle'], string> = {
    NOT_INSTALLED: 'Enable AI narration',
    CHECKING: 'Checking compatibility…',
    DOWNLOADING: `Setting up… ${modelState.percent === null ? '' : `${modelState.percent.toFixed(0)}%`}`.trim(),
    VERIFYING: 'Verifying model…',
    INSTALLED: 'Listen',
    INITIALIZING: 'Preparing narrator…',
    READY: 'Listen',
    ERROR: 'Retry setup',
    REMOVING: 'Removing model…',
  };
  const kokoroMetrics = getKokoroMetrics();
  const averageGenerationMs = generationLatencies.current.length
    ? generationLatencies.current.reduce((sum, value) => sum + value, 0) / generationLatencies.current.length
    : 0;
  const audioMemoryBytes = [...cache.current.values()].reduce((sum, value) => sum + value.bytes, 0);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); if (!['INSTALLED', 'READY'].includes(modelState.lifecycle)) setExpanded(true); }}>
        {toolbarLabel[modelState.lifecycle]}
      </button>
      {selectionAvailable && <button type="button" onClick={readSelection}>Read selection</button>}
      {open && createPortal((
        <section className={`narration-player${expanded ? ' expanded' : ''}`} aria-label="Neural narration player">
          {expanded && <div className="narration-settings" aria-label="Narration settings">
            <div className="narration-settings-header">
              <div><strong>Audio settings</strong><span>{providerLabel}</span></div>
              <button type="button" onClick={() => setExpanded(false)} aria-label="Collapse audio settings">⌄</button>
            </div>
            <div className="narration-controls">
              <label>Provider<select value={preferences.provider} onChange={(event) => { stop(); updatePreferences({ ...preferencesRef.current, provider: event.target.value === 'system' ? 'system' : 'kokoro' }); }}><option value="kokoro">Kokoro neural</option><option value="system">Local system voice</option></select></label>
              <label className="check-setting"><input type="checkbox" checked={preferences.highlightEnabled} onChange={(event) => updatePreferences({ ...preferencesRef.current, highlightEnabled: event.target.checked })} /> Highlight passage</label>
              <label className="check-setting"><input type="checkbox" checked={preferences.autoScrollEnabled} onChange={(event) => updatePreferences({ ...preferencesRef.current, autoScrollEnabled: event.target.checked })} /> Auto-scroll</label>
            </div>
            <div className="voice-library">
              <strong>Choose narrator</strong>
              <div className="voice-filters">
                <select aria-label="Narrator voice" value={preferences.voice} onChange={(event) => { stop(); clearGeneratedAudio(); updatePreferences({ ...preferencesRef.current, voice: event.target.value }); }}>
                  {KOKORO_VOICES.map((voice) => <option key={voice[0]} value={voice[0]}>{voice[1]} · {voice[3]}</option>)}
                </select>
                <button type="button" onClick={() => void previewVoice()}>Preview selected voice</button>
              </div>
            </div>
            <fieldset className="narration-tuning">
              <legend>Narration tuning</legend>
              <label>Sentence pause target <input type="range" min="150" max="500" step="25" value={preferences.sentencePauseMs} onChange={(event) => updateNarrationTuning({ ...preferencesRef.current, sentencePauseMs: Number(event.target.value) })} /><span>{preferences.sentencePauseMs}ms</span></label>
              <label>Paragraph pause target <input type="range" min="350" max="1000" step="50" value={preferences.paragraphPauseMs} onChange={(event) => updateNarrationTuning({ ...preferencesRef.current, paragraphPauseMs: Number(event.target.value) })} /><span>{preferences.paragraphPauseMs}ms</span></label>
              <label>Heading pause target <input type="range" min="500" max="1400" step="50" value={preferences.headingPauseMs} onChange={(event) => updateNarrationTuning({ ...preferencesRef.current, headingPauseMs: Number(event.target.value) })} /><span>{preferences.headingPauseMs}ms</span></label>
              <label className="check-setting"><input type="checkbox" checked={preferences.smartAbbreviations} onChange={(event) => updateNarrationTuning({ ...preferencesRef.current, smartAbbreviations: event.target.checked })} /> Smart abbreviation expansion</label>
              <label className="check-setting"><input type="checkbox" checked={preferences.skipCitations} onChange={(event) => updateNarrationTuning({ ...preferencesRef.current, skipCitations: event.target.checked })} /> Skip citation markers</label>
              <button type="button" onClick={resetNarrationTuning}>Reset tuning</button>
            </fieldset>
            <dl className="narration-diagnostics">
              <div><dt>Initialization</dt><dd>{kokoroMetrics.initializationMs ? `${kokoroMetrics.initializationKind} ${(kokoroMetrics.initializationMs / 1000).toFixed(2)}s` : 'Not initialized'}</dd></div>
              <div><dt>First audible audio</dt><dd>{firstAudibleAt.current ? `${((firstAudibleAt.current - sessionStartedAt.current) / 1000).toFixed(2)}s` : '—'}</dd></div>
              <div><dt>Playable buffer</dt><dd>{bufferedPlaybackSeconds().toFixed(1)}s · {cache.current.size} chunks</dd></div>
              <div><dt>Audio memory</dt><dd>{(audioMemoryBytes / 1024 / 1024).toFixed(1)} MB</dd></div>
              <div><dt>Average generation</dt><dd>{averageGenerationMs ? `${(averageGenerationMs / 1000).toFixed(2)}s` : '—'}</dd></div>
              <div><dt>Playback</dt><dd>{preferences.playbackRate}× · {underruns} underruns</dd></div>
            </dl>
            <div className="narration-model-actions">
              <span>{modelState.stage}{modelState.storageBytes ? ` · ${(modelState.storageBytes / 1024 / 1024).toFixed(1)} MB` : ''}</span>
              {modelState.lifecycle === 'NOT_INSTALLED' || modelState.lifecycle === 'ERROR' ? <button type="button" onClick={() => void installTtsModel().then(setModelState)}>{modelState.lifecycle === 'ERROR' ? 'Retry setup' : 'Enable AI narration'}</button> : null}
              {['CHECKING', 'DOWNLOADING', 'VERIFYING'].includes(modelState.lifecycle) && <button type="button" onClick={() => void cancelTtsModelInstall().then(setModelState)}>Cancel setup</button>}
              {['INSTALLED', 'READY'].includes(modelState.lifecycle) && <><button type="button" onClick={() => start()}>Restart article</button><button type="button" onClick={() => void handleRemoveModel()}>Remove model</button></>}
            </div>
            {modelState.lifecycle === 'NOT_INSTALLED' && <p className="narration-download-note">Optional one-time setup downloads the Kokoro model and Heart and Michael voices. Setup continues if this panel closes.</p>}
            {modelState.lifecycle === 'DOWNLOADING' && <div className="narration-setup-progress"><progress value={modelState.percent ?? undefined} max="100" /><span>{modelState.percent === null ? 'Working…' : `${modelState.percent.toFixed(1)}%`} · {(modelState.downloadedBytes / 1024 / 1024).toFixed(1)} MB{modelState.totalBytes ? ` / ${(modelState.totalBytes / 1024 / 1024).toFixed(1)} MB` : ''}</span></div>}
            {modelState.error && <p className="narration-error" role="alert">{modelState.error}</p>}
            {error && <p className="narration-error" role="alert">{error} <button type="button" onClick={() => start()}>Retry</button></p>}
          </div>}
          <div className="narration-compact">
            <button type="button" onClick={() => void playIndex(Math.max(0, currentIndex - 1))} aria-label="Previous passage">‹</button>
            <button className="narration-play" type="button" onClick={needsStart ? () => start() : togglePlayback}>{status === 'playing' ? 'Pause' : needsStart && preferences.provider === 'kokoro' && !getKokoroBackend() ? 'Initialize & play' : 'Play'}</button>
            <button type="button" onClick={stop}>Stop</button>
            <button type="button" onClick={() => void playIndex(Math.min(chunks.length - 1, currentIndex + 1))} aria-label="Next passage">›</button>
            <div className="narration-summary">
              <strong title={articleTitle}>{articleTitle}</strong>
              <span>{selectedVoice?.[1] ?? preferences.voice} · {providerLabel}</span>
              <span>{status} · passage {chunks.length ? currentIndex + 1 : 0}/{chunks.length}</span>
              <small>{statusDetail}</small>
            </div>
            <label className="narration-speed" aria-label="Playback speed"><select value={preferences.playbackRate} onChange={(event) => updatePreferences({ ...preferencesRef.current, playbackRate: Number(event.target.value) })}>{PLAYBACK_RATES.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
            <label className="narration-volume" aria-label="Volume"><span>Vol</span><input type="range" min="0" max="1" step="0.05" value={preferences.volume} onChange={(event) => updatePreferences({ ...preferencesRef.current, volume: Number(event.target.value) })} /></label>
            <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-label="Expand audio settings">{expanded ? '⌄' : '⌃'}</button>
            <button type="button" onClick={closePlayer} aria-label="Close narration player">×</button>
          </div>
          <progress value={progress} max="100" aria-label="Narration passage progress" />
        </section>
      ), document.body)}
    </>
  );
}
