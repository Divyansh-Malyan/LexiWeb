import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { browser } from 'wxt/browser';

import { DEFAULT_NARRATION_PREFERENCES, KOKORO_VOICES, PLAYBACK_RATES } from '../constants/tts';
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
  subscribeTtsModelState,
  DEFAULT_TTS_MODEL_STATE,
} from '../services/ttsModelManager';
import {
  getNarrationPreferences,
  saveNarrationPreferences,
  subscribeNarrationPreferences,
} from '../services/ttsStorage';
import {
  createNarrationRequest,
  prepareNarrationRequest,
  type NarrationRequest,
} from '../services/narrationRequest';
import {
  collectArticleSpeechChunks,
  createSelectionSpeechChunks,
} from '../services/ttsText';
import type {
  GeneratedSpeech,
  NarrationPreferences,
  NarrationStatus,
  SpeechChunk,
  TtsLoadProgress,
} from '../types/tts';
import type { TtsModelState } from '../types/ttsModel';

interface ReaderNarrationProps {
  article: HTMLElement | null;
  articleTitle?: string;
  autoStart?: boolean;
  narrationMode?: 'article' | 'selection';
}

interface CapturedNarrationSelection {
  text: string;
  range: Range;
  startContainer: Node;
  startOffset: number;
  endContainer: Node;
  endOffset: number;
  sourceDocument: Document;
}

interface CachedAudio {
  index: number;
  voice: string;
  url: string;
  duration: number;
  generationMs: number;
  bytes: number;
}

const TARGET_BUFFER_SECONDS = 30;
const MAX_BUFFER_SECONDS = 60;

function audioCacheKey(voice: string, index: number): string {
  return `${voice}:${index}`;
}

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

const SELECTION_HIGHLIGHT_NAME = 'lexiweb-narration-selection';

export default function ReaderNarration({ article, articleTitle = 'Current article', autoStart = false, narrationMode = 'article' }: ReaderNarrationProps) {
  const [open, setOpen] = useState(false);
  const [setupVisible, setSetupVisible] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [status, setStatus] = useState<NarrationStatus>('idle');
  const [error, setError] = useState('');
  const [chunks, setChunks] = useState<SpeechChunk[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [modelState, setModelState] = useState<TtsModelState>(DEFAULT_TTS_MODEL_STATE);
  const [selectionAvailable, setSelectionAvailable] = useState(false);
  const [voice, setVoice] = useState(DEFAULT_NARRATION_PREFERENCES.voice);
  const [playbackRate, setPlaybackRate] = useState(DEFAULT_NARRATION_PREFERENCES.playbackRate);
  const audio = useRef<HTMLAudioElement | null>(null);
  const cache = useRef(new Map<string, CachedAudio>());
  const pending = useRef(new Map<string, Promise<CachedAudio>>());
  const chunksRef = useRef<SpeechChunk[]>([]);
  const indexRef = useRef(0);
  const preferencesRef = useRef<NarrationPreferences>({ ...DEFAULT_NARRATION_PREFERENCES });
  const generationToken = useRef(0);
  const playbackIntent = useRef(false);
  const localPreferenceWrites = useRef(0);
  const desiredVoice = useRef(DEFAULT_NARRATION_PREFERENCES.voice);
  const desiredPlaybackRate = useRef(DEFAULT_NARRATION_PREFERENCES.playbackRate);
  const autoStarted = useRef(false);
  const playerId = useRef(crypto.randomUUID());
  const narrationChannel = useRef<BroadcastChannel | null>(null);
  const sessionStartedAt = useRef(0);
  const firstAudibleAt = useRef(0);
  const generationLatencies = useRef<number[]>([]);
  const underruns = useRef(0);
  const playbackDetail = useRef('');
  const requestRevision = useRef(0);
  const pendingNarration = useRef<NarrationRequest | null>(null);
  const lastNarration = useRef<NarrationRequest | null>(null);
  const activeNarration = useRef<NarrationRequest | null>(null);
  const capturedSelection = useRef<CapturedNarrationSelection | null>(null);

  function getHighlightRegistry() {
    return (CSS as typeof CSS & {
      highlights?: { set(name: string, highlight: unknown): void; delete(name: string): boolean };
    }).highlights;
  }

  function clearNarrationHighlight() {
    article?.querySelectorAll('.narration-active').forEach((value) => value.classList.remove('narration-active'));
    getHighlightRegistry()?.delete(SELECTION_HIGHLIGHT_NAME);
  }

  function setSelectionHighlight(range: Range) {
    const HighlightConstructor = (globalThis as typeof globalThis & {
      Highlight?: new (...ranges: Range[]) => unknown;
    }).Highlight;
    const registry = getHighlightRegistry();
    if (HighlightConstructor && registry) registry.set(SELECTION_HIGHLIGHT_NAME, new HighlightConstructor(range.cloneRange()));
  }

  useEffect(() => {
    void getNarrationPreferences().then((saved) => {
      preferencesRef.current = saved;
      desiredVoice.current = saved.voice;
      desiredPlaybackRate.current = saved.playbackRate;
      setVoice(saved.voice);
      setPlaybackRate(saved.playbackRate);
    });
    void getTtsModelState().then(setModelState).catch(() => {});
    const unsubscribeModel = subscribeTtsModelState(setModelState);
    const unsubscribePreferences = subscribeNarrationPreferences((saved) => {
      const ignoreStaleLocalVoice = localPreferenceWrites.current > 0 && saved.voice !== desiredVoice.current;
      const ignoreStaleLocalSpeed = localPreferenceWrites.current > 0 && saved.playbackRate !== desiredPlaybackRate.current;
      if (!ignoreStaleLocalVoice && saved.voice !== preferencesRef.current.voice) {
        applyVoicePreference(saved.voice, false);
      }
      if (!ignoreStaleLocalSpeed && saved.playbackRate !== preferencesRef.current.playbackRate) {
        applySpeedPreference(saved.playbackRate, false);
      }
      preferencesRef.current = {
        ...saved,
        voice: preferencesRef.current.voice,
        playbackRate: preferencesRef.current.playbackRate,
      };
    });
    return () => {
      unsubscribeModel();
      unsubscribePreferences();
    };
  }, []);

  useEffect(() => {
    const handleMessage = (message: unknown) => {
      if (message && typeof message === 'object' && 'type' in message && message.type === 'LEXIWEB_NARRATION_STOP_ALL') {
        requestRevision.current += 1;
        pendingNarration.current = null;
        setSetupVisible(false);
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
      if (!chunksRef.current.length) return;
      const nextIndex = indexRef.current + 1;
      if (
        nextIndex < chunksRef.current.length
        && !cache.current.has(audioCacheKey(preferencesRef.current.voice, nextIndex))
      ) {
        underruns.current += 1;
        console.debug('[LexiWeb narration] buffer underrun', {
          chunk: nextIndex + 1,
          underruns: underruns.current,
        });
      }
      void playIndex(nextIndex);
    };
    const handlePlaying = () => {
      if (!chunksRef.current.length) {
        element.pause();
        return;
      }
      if (firstAudibleAt.current === 0) firstAudibleAt.current = performance.now();
      highlight(indexRef.current);
      setStatus('playing');
      setAutoplayBlocked(false);
      setError('');
      console.debug('[LexiWeb narration] playback', {
        chunk: indexRef.current + 1,
        chunks: chunksRef.current.length,
        detail: playbackDetail.current,
        firstAudibleMs: firstAudibleAt.current - sessionStartedAt.current,
        model: getKokoroMetrics(),
        underruns: underruns.current,
      });
    };
    const handleError = () => {
      if (!chunksRef.current.length) return;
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
      cache.current.clear();
      generationToken.current += 1;
      clearNarrationHighlight();
    };
  }, [article]);

  useEffect(() => {
    if (
      !article
      || !autoStart
      || autoStarted.current
      || !article.innerText.trim()
    ) return;
    autoStarted.current = true;
    requestDefaultNarration();
  }, [article, autoStart]);

  useEffect(() => {
    if (['INSTALLED', 'READY'].includes(modelState.lifecycle)) {
      const request = pendingNarration.current;
      if (request) fulfillNarrationRequest(request);
      else setSetupVisible(false);
      return;
    }
    if (
      modelState.lifecycle === 'NOT_INSTALLED'
      && /cancelled|removed/i.test(modelState.stage)
      && pendingNarration.current
    ) {
      requestRevision.current += 1;
      pendingNarration.current = null;
      setError(modelState.stage);
    }
  }, [modelState.lifecycle, modelState.stage]);

  useEffect(() => () => {
    requestRevision.current += 1;
    pendingNarration.current = null;
  }, []);

  useEffect(() => {
    const handleSelection = () => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed || !article) {
        setSelectionAvailable(false);
        return;
      }
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      const insideArticle = article.contains(range.startContainer) && article.contains(range.endContainer);
      if (!insideArticle || text.trim().length < 1) {
        setSelectionAvailable(false);
        return;
      }
      const clonedRange = range.cloneRange();
      capturedSelection.current = {
        text,
        range: clonedRange,
        startContainer: clonedRange.startContainer,
        startOffset: clonedRange.startOffset,
        endContainer: clonedRange.endContainer,
        endOffset: clonedRange.endOffset,
        sourceDocument: clonedRange.startContainer.ownerDocument ?? document,
      };
      setSelectionAvailable(true);
    };
    document.addEventListener('selectionchange', handleSelection);
    return () => document.removeEventListener('selectionchange', handleSelection);
  }, [article]);

  function reportProgress(progress: TtsLoadProgress) {
    setStatus(progress.status === 'progress' ? 'downloading' : 'initializing');
    console.debug('[LexiWeb narration] model progress', progress);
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
    const activeVoice = preferencesRef.current.voice;
    for (let index = fromIndex; index < chunksRef.current.length; index += 1) {
      const value = cache.current.get(audioCacheKey(activeVoice, index));
      if (!value) break;
      seconds += value.duration / preferencesRef.current.playbackRate;
    }
    return seconds;
  }

  function trimAudioCache(current: number) {
    for (const [key, value] of cache.current) {
      if (value.index < current - 1) {
        URL.revokeObjectURL(value.url);
        cache.current.delete(key);
      }
    }
    let generatedSeconds = [...cache.current.values()].reduce(
      (sum, value) => sum + value.duration / preferencesRef.current.playbackRate,
      0
    );
    for (const [key, value] of [...cache.current.entries()].sort((a, b) => b[1].index - a[1].index)) {
      if (generatedSeconds <= MAX_BUFFER_SECONDS || value.index <= current + 1) break;
      generatedSeconds -= value.duration / preferencesRef.current.playbackRate;
      URL.revokeObjectURL(value.url);
      cache.current.delete(key);
    }
  }

  async function ensureAudio(index: number, token: number): Promise<CachedAudio> {
    const requestedVoice = preferencesRef.current.voice;
    const key = audioCacheKey(requestedVoice, index);
    const existing = cache.current.get(key);
    if (existing) return existing;
    const existingPending = pending.current.get(key);
    if (existingPending) return existingPending;
    const chunk = chunksRef.current[index];
    if (!chunk) throw new Error('Narration passage is unavailable.');
    const activeRequest = activeNarration.current;
    console.debug('[LexiWeb narration request]', {
      stage: 'synthesis',
      requestId: activeRequest?.id ?? 'unknown',
      mode: activeRequest?.mode ?? chunk.mode,
      sourceTextLength: activeRequest?.sourceTextLength ?? chunk.text.length,
      queueSize: chunksRef.current.length,
      firstSynthesisInput: chunk.text,
      chunkIndex: index,
    });
    const promise = generateKokoroSpeech(
      chunk.text,
      requestedVoice,
      reportProgress,
      () => token === generationToken.current && requestedVoice === preferencesRef.current.voice
    )
      .then((generated) => {
        if (token !== generationToken.current || requestedVoice !== preferencesRef.current.voice) {
          throw new DOMException('Stale narration generation', 'AbortError');
        }
        const prepared = addBoundaryPause(generated, chunk, preferencesRef.current);
        const value = {
          index,
          voice: requestedVoice,
          url: createWaveUrl(prepared),
          duration: prepared.samples.length / prepared.sampleRate,
          generationMs: generated.generationMs,
          bytes: prepared.samples.byteLength,
        };
        generationLatencies.current.push(generated.generationMs);
        cache.current.set(key, value);
        trimAudioCache(indexRef.current);
        console.debug('[LexiWeb narration] generated', {
          chunk: index + 1,
          voice: requestedVoice,
          generationMs: generated.generationMs,
          audioSeconds: value.duration,
          bufferedSeconds: bufferedPlaybackSeconds(),
          cacheBytes: [...cache.current.values()].reduce((sum, item) => sum + item.bytes, 0),
        });
        return value;
      })
      .finally(() => {
        if (pending.current.get(key) === promise) pending.current.delete(key);
      });
    pending.current.set(key, promise);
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
    clearNarrationHighlight();
    const chunk = chunksRef.current[index];
    if (!chunk || !preferencesRef.current.highlightEnabled) return;
    const selectionRect = chunk.sourceRange?.getBoundingClientRect();
    if (chunk.mode === 'selection' && chunk.sourceRange) setSelectionHighlight(chunk.sourceRange);
    const element = chunk.element;
    if (element) element.classList.add('narration-active');
    const rect = selectionRect ?? element?.getBoundingClientRect();
    if (!rect) return;
    if (preferencesRef.current.autoScrollEnabled) {
      const toolbar = document.querySelector<HTMLElement>('.reader-toolbar');
      const player = document.querySelector<HTMLElement>('.narration-player');
      const topInset = (toolbar?.getBoundingClientRect().height ?? 0) + 20;
      const bottomInset = (player?.getBoundingClientRect().height ?? 0) + 20;
      const availableHeight = Math.max(0, window.innerHeight - topInset - bottomInset);
      const target = window.scrollY + rect.top
        - topInset - Math.max(0, (availableHeight - rect.height) / 2);
      window.scrollTo({
        top: Math.max(0, target),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
  }

  async function playIndex(index: number) {
    if (index < 0 || index >= chunksRef.current.length) {
      playbackIntent.current = false;
      setStatus('completed');
      clearNarrationHighlight();
      return;
    }
    const token = generationToken.current;
    indexRef.current = index;
    setCurrentIndex(index);
    setError('');
    setStatus(cache.current.has(audioCacheKey(preferencesRef.current.voice, index)) ? 'buffering' : 'generating');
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
        console.debug('[LexiWeb narration] system playback', { voice: localVoice.name, chunk: index + 1 });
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
      audio.current.dataset.voice = generated.voice;
      audio.current.load();
      audio.current.playbackRate = preferencesRef.current.playbackRate;
      audio.current.preservesPitch = true;
      audio.current.volume = preferencesRef.current.volume;
      const rtf = generated.duration > 0 ? generated.generationMs / 1000 / generated.duration : 0;
      playbackDetail.current = `${getKokoroBackend() ?? 'Kokoro'} · ${generated.duration.toFixed(1)}s audio · RTF ${rtf.toFixed(2)}`;
      void audio.current.play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => {
          if (token !== generationToken.current) return;
          playbackIntent.current = false;
          setAutoplayBlocked(true);
          setError('Your browser blocked automatic playback. Choose Resume narration.');
          setStatus('paused');
        });
      void fillBuffer(index + 1, token).catch(() => {});
    } catch (caught) {
      if (token !== generationToken.current) return;
      setError(caught instanceof Error ? caught.message : 'Narration generation failed.');
      setStatus('error');
    }
  }

  function beginPlayback(nextChunks: readonly SpeechChunk[], startIndex: number) {
    narrationChannel.current?.postMessage({ playerId: playerId.current });
    audio.current?.pause();
    clearGeneratedAudio();
    const activeChunks = [...nextChunks];
    chunksRef.current = activeChunks;
    setChunks(activeChunks);
    const safeStartIndex = Math.max(0, Math.min(startIndex, nextChunks.length - 1));
    indexRef.current = safeStartIndex;
    setCurrentIndex(safeStartIndex);
    sessionStartedAt.current = performance.now();
    firstAudibleAt.current = 0;
    underruns.current = 0;
    playbackIntent.current = true;
    setAutoplayBlocked(false);
    setSetupVisible(false);
    setOpen(true);
    void playIndex(safeStartIndex);
  }

  function fulfillNarrationRequest(request: NarrationRequest) {
    if (pendingNarration.current?.id !== request.id) return;
    pendingNarration.current = null;
    activeNarration.current = request;
    console.debug('[LexiWeb narration request]', {
      stage: 'model-ready',
      requestId: request.id,
      mode: request.mode,
      sourceTextLength: request.sourceTextLength,
      queueSize: request.queue.length,
      firstSynthesisInput: request.queue[0]?.text ?? '',
    });
    beginPlayback(request.queue, request.startIndex);
  }

  function createArticleRequest(): NarrationRequest | null {
    if (!article) return null;
    const queue = collectArticleSpeechChunks(article, preferencesRef.current);
    if (!queue.length) {
      setError('No readable article passages were found.');
      return null;
    }
    return createNarrationRequest({
      id: crypto.randomUUID(),
      mode: 'article',
      source: article,
      sourceTextLength: article.innerText.length,
      queue,
      startIndex: 0,
    });
  }

  function createCapturedSelectionRequest(): NarrationRequest | null {
    const captured = capturedSelection.current;
    if (!captured || captured.sourceDocument !== document || !captured.text.trim()) {
      setError('The selected text is no longer available. Select text and choose Read selection again.');
      return null;
    }
    const queue = createSelectionSpeechChunks(captured.text, captured.range, preferencesRef.current);
    if (!queue.length) {
      setError('The selected text does not contain any narratable content.');
      return null;
    }
    return createNarrationRequest({
      id: crypto.randomUUID(),
      mode: 'selection',
      source: {
        text: captured.text,
        range: captured.range.cloneRange(),
        startContainer: captured.startContainer,
        startOffset: captured.startOffset,
        endContainer: captured.endContainer,
        endOffset: captured.endOffset,
        document: captured.sourceDocument,
      },
      sourceTextLength: captured.text.length,
      queue,
      startIndex: 0,
    });
  }

  function createDedicatedSelectionRequest(): NarrationRequest | null {
    if (!article || !article.innerText.trim()) {
      setError('The selected text is unavailable.');
      return null;
    }
    const range = document.createRange();
    range.selectNodeContents(article);
    const text = article.innerText;
    const queue = createSelectionSpeechChunks(text, range, preferencesRef.current);
    return createNarrationRequest({
      id: crypto.randomUUID(),
      mode: 'selection',
      source: {
        text,
        range: range.cloneRange(),
        startContainer: range.startContainer,
        startOffset: range.startOffset,
        endContainer: range.endContainer,
        endOffset: range.endOffset,
        document,
      },
      sourceTextLength: text.length,
      queue,
      startIndex: 0,
    });
  }

  function requestDefaultNarration() {
    const request = narrationMode === 'selection' ? createDedicatedSelectionRequest() : createArticleRequest();
    if (request) void requestNarration(request);
  }

  async function requestNarration(request: NarrationRequest) {
    if (!request.queue.length) {
      setError(request.mode === 'selection'
        ? 'The selected text does not contain any narratable content.'
        : 'No readable article passages were found.');
      return;
    }
    requestRevision.current += 1;
    pendingNarration.current = request;
    lastNarration.current = request;
    console.debug('[LexiWeb narration request]', {
      stage: 'captured',
      requestId: request.id,
      mode: request.mode,
      sourceTextLength: request.sourceTextLength,
      queueSize: request.queue.length,
      firstSynthesisInput: request.queue[0]?.text ?? '',
    });
    playbackIntent.current = false;
    generationToken.current += 1;
    pending.current.clear();
    audio.current?.pause();
    speechSynthesis.cancel();
    setOpen(false);
    setAutoplayBlocked(false);
    setError('');

    try {
      const prepared = await prepareNarrationRequest(request, getTtsModelState);
      const actualState = prepared.model;
      if (pendingNarration.current?.id !== request.id) return;
      setModelState(actualState);
      if (['INSTALLED', 'READY'].includes(actualState.lifecycle)) {
        fulfillNarrationRequest(request);
        return;
      }
      setSetupVisible(true);
      if (['CHECKING', 'DOWNLOADING', 'VERIFYING', 'INITIALIZING'].includes(actualState.lifecycle)) return;
      const installing = await installTtsModel();
      if (pendingNarration.current?.id === request.id) setModelState(installing);
    } catch (caught) {
      if (pendingNarration.current?.id !== request.id) return;
      setSetupVisible(true);
      setError(caught instanceof Error ? caught.message : 'AI narration setup could not start.');
    }
  }

  function readSelection() {
    const request = createCapturedSelectionRequest();
    if (request) void requestNarration(request);
  }

  async function cancelSetup() {
    requestRevision.current += 1;
    pendingNarration.current = null;
    setError('Narration setup was cancelled.');
    setModelState(await cancelTtsModelInstall());
  }

  function retrySetup() {
    const previous = lastNarration.current;
    if (previous) void requestNarration(previous);
    else void installTtsModel().then(setModelState);
  }

  function togglePlayback() {
    if (preferencesRef.current.provider === 'system') {
      if (speechSynthesis.paused) {
        playbackIntent.current = true;
        speechSynthesis.resume();
        setStatus('playing');
      } else if (speechSynthesis.speaking) {
        playbackIntent.current = false;
        speechSynthesis.pause();
        setStatus('paused');
      } else {
        const previous = lastNarration.current;
        if (previous) void requestNarration(previous);
        else requestDefaultNarration();
      }
      return;
    }
    const element = audio.current;
    if (!element || chunksRef.current.length === 0) {
      const previous = lastNarration.current;
      if (previous) void requestNarration(previous);
      else requestDefaultNarration();
      return;
    }
    if (!element.getAttribute('src') || element.dataset.voice !== preferencesRef.current.voice) {
      playbackIntent.current = true;
      void playIndex(indexRef.current);
      return;
    }
    if (element.paused) {
      playbackIntent.current = true;
      void element.play()
        .then(() => { setAutoplayBlocked(false); setError(''); setStatus('playing'); })
        .catch(() => { setAutoplayBlocked(true); setError('Playback is still blocked. Choose Resume narration again.'); });
    } else {
      playbackIntent.current = false;
      element.pause();
      setStatus('paused');
    }
  }

  function stop() {
    playbackIntent.current = false;
    generationToken.current += 1;
    audio.current?.pause();
    speechSynthesis.cancel();
    if (audio.current) audio.current.currentTime = 0;
    setStatus('stopped');
    setElapsed(0);
    clearNarrationHighlight();
  }

  function closeNarration() {
    requestRevision.current += 1;
    pendingNarration.current = null;
    lastNarration.current = null;
    activeNarration.current = null;
    playbackIntent.current = false;
    audio.current?.pause();
    speechSynthesis.cancel();
    if (audio.current) {
      audio.current.removeAttribute('src');
      delete audio.current.dataset.voice;
      audio.current.load();
    }
    clearGeneratedAudio();
    chunksRef.current = [];
    indexRef.current = 0;
    setChunks([]);
    setCurrentIndex(0);
    setElapsed(0);
    setDuration(0);
    setAutoplayBlocked(false);
    setSetupVisible(false);
    setError('');
    setStatus('idle');
    setOpen(false);
    clearNarrationHighlight();
    window.scrollTo(window.scrollX, window.scrollY);
  }

  function applyVoicePreference(nextVoice: string, persist = true) {
    const supportedVoice = KOKORO_VOICES.some(([id]) => id === nextVoice) ? nextVoice : 'af_heart';
    if (supportedVoice === preferencesRef.current.voice) {
      setVoice(supportedVoice);
      return;
    }
    const shouldResume = playbackIntent.current;
    generationToken.current += 1;
    pending.current.clear();
    audio.current?.pause();
    speechSynthesis.cancel();
    if (audio.current) {
      audio.current.removeAttribute('src');
      delete audio.current.dataset.voice;
      audio.current.load();
    }
    for (const value of cache.current.values()) URL.revokeObjectURL(value.url);
    cache.current.clear();
    const updated = { ...preferencesRef.current, voice: supportedVoice };
    preferencesRef.current = updated;
    desiredVoice.current = supportedVoice;
    setVoice(supportedVoice);
    setElapsed(0);
    setDuration(0);
    if (persist) {
      localPreferenceWrites.current += 1;
      void saveNarrationPreferences(updated).finally(() => { localPreferenceWrites.current -= 1; });
    }
    console.debug('[LexiWeb narration] voice changed', {
      voice: supportedVoice,
      chunk: indexRef.current + 1,
      resume: shouldResume,
      generation: generationToken.current,
    });
    if (!chunksRef.current.length) return;
    if (shouldResume) {
      playbackIntent.current = true;
      void playIndex(indexRef.current);
    } else {
      playbackIntent.current = false;
      setStatus('paused');
      highlight(indexRef.current);
    }
  }

  function applySpeedPreference(nextRate: number, persist = true) {
    const supportedRate = PLAYBACK_RATES.includes(nextRate as typeof PLAYBACK_RATES[number]) ? nextRate : 1;
    const updated = { ...preferencesRef.current, playbackRate: supportedRate };
    preferencesRef.current = updated;
    desiredPlaybackRate.current = supportedRate;
    setPlaybackRate(supportedRate);
    if (audio.current) {
      audio.current.playbackRate = supportedRate;
      audio.current.preservesPitch = true;
    }
    trimAudioCache(indexRef.current);
    if (persist) {
      localPreferenceWrites.current += 1;
      void saveNarrationPreferences(updated).finally(() => { localPreferenceWrites.current -= 1; });
    }
    const token = generationToken.current;
    if (playbackIntent.current) void fillBuffer(indexRef.current + 1, token).catch(() => {});
  }

  const paragraphStarts = chunks.reduce<number[]>((starts, chunk, index) => {
    if (index === 0 || chunk.passageId !== chunks[index - 1]?.passageId) starts.push(index);
    return starts;
  }, []);
  const currentParagraph = Math.max(0, paragraphStarts.findIndex((start, index) => (
    currentIndex >= start && currentIndex < (paragraphStarts[index + 1] ?? chunks.length)
  )));
  const paragraphStart = paragraphStarts[currentParagraph] ?? 0;
  const paragraphEnd = paragraphStarts[currentParagraph + 1] ?? chunks.length;
  const paragraphChunkProgress = paragraphEnd > paragraphStart
    ? (currentIndex - paragraphStart + (duration > 0 ? Math.min(1, elapsed / duration) : 0)) / (paragraphEnd - paragraphStart)
    : 0;
  const progress = paragraphStarts.length
    ? Math.min(100, ((currentParagraph + paragraphChunkProgress) / paragraphStarts.length) * 100)
    : 0;
  const needsStart = chunks.length === 0 || ['idle', 'stopped', 'completed', 'error'].includes(status);
  const toolbarLabel: Record<TtsModelState['lifecycle'], string> = {
    NOT_INSTALLED: 'Listen',
    CHECKING: 'Checking compatibility…',
    DOWNLOADING: `Setting up… ${modelState.percent === null ? '' : `${modelState.percent.toFixed(0)}%`}`.trim(),
    VERIFYING: 'Verifying model…',
    INSTALLED: 'Listen',
    INITIALIZING: 'Preparing narrator…',
    READY: 'Listen',
    ERROR: 'Listen',
    REMOVING: 'Removing model…',
  };
  function navigateParagraph(offset: -1 | 1) {
    if (!chunksRef.current.length) return;
    const targetParagraph = Math.max(0, Math.min(paragraphStarts.length - 1, currentParagraph + offset));
    if (targetParagraph === currentParagraph) return;
    generationToken.current += 1;
    pending.current.clear();
    audio.current?.pause();
    speechSynthesis.cancel();
    const targetIndex = paragraphStarts[targetParagraph] ?? 0;
    indexRef.current = targetIndex;
    setCurrentIndex(targetIndex);
    setElapsed(0);
    setDuration(0);
    if (playbackIntent.current) void playIndex(targetIndex);
    else {
      setStatus('paused');
      highlight(targetIndex);
    }
  }

  const preparing = ['downloading', 'initializing', 'generating', 'buffering'].includes(status);
  const playLabel = autoplayBlocked ? 'Resume narration' : status === 'playing' ? 'Pause narration' : 'Play narration';
  const setupRunning = ['CHECKING', 'DOWNLOADING', 'VERIFYING', 'INITIALIZING'].includes(modelState.lifecycle);

  return (
    <>
      <button type="button" onClick={requestDefaultNarration}>
        {toolbarLabel[modelState.lifecycle]}
      </button>
      {selectionAvailable && <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={readSelection}>Read selection</button>}
      {setupVisible && createPortal((
        <section className="narration-player narration-setup" aria-label="AI narration setup">
          <div className="narration-setup-content">
            <div>
              <strong>One-time narration setup</strong>
              <p>{modelState.error || error || modelState.stage || 'The local Kokoro model must be downloaded before narration can begin.'}</p>
            </div>
            {setupRunning && <div className="narration-setup-progress">
              <progress value={modelState.percent ?? undefined} max="100" aria-label="Narration model setup progress" />
              <span>{modelState.percent === null ? 'Preparing…' : `${modelState.percent.toFixed(0)}%`}</span>
            </div>}
            {setupRunning
              ? <button type="button" onClick={() => void cancelSetup()}>Cancel</button>
              : <button type="button" onClick={retrySetup}>Retry setup</button>}
          </div>
        </section>
      ), document.body)}
      {open && chunks.length > 0 && createPortal((
        <section className="narration-player" aria-label="Narration player">
          {preparing ? <div className="narration-preparing" role="status">
            <span className="narration-spinner" aria-hidden="true" />
            <strong>Preparing narration…</strong>
          </div> : <div className="narration-compact">
            <button type="button" onClick={() => navigateParagraph(-1)} disabled={!chunks.length || currentParagraph === 0} aria-label="Previous paragraph" title="Previous paragraph">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M11 6 5 12l6 6M19 6l-6 6 6 6" /></svg>
            </button>
            <button className={`narration-play${autoplayBlocked ? ' autoplay-blocked' : ''}`} type="button" onClick={needsStart && !autoplayBlocked ? () => {
              const previous = lastNarration.current;
              if (previous) void requestNarration(previous);
              else requestDefaultNarration();
            } : togglePlayback} aria-label={playLabel} title={playLabel}>
              {autoplayBlocked
                ? 'Resume'
                : status === 'playing'
                ? <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg>
                : <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 5 11 7-11 7Z" /></svg>}
            </button>
            <button type="button" onClick={() => navigateParagraph(1)} disabled={!chunks.length || currentParagraph >= paragraphStarts.length - 1} aria-label="Next paragraph" title="Next paragraph">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 6 6 6-6 6M13 6l6 6-6 6" /></svg>
            </button>
            <div className="narration-progress" aria-label={`Paragraph ${paragraphStarts.length ? currentParagraph + 1 : 0} of ${paragraphStarts.length}`}>
              <span aria-hidden="true">{paragraphStarts.length ? currentParagraph + 1 : 0} / {paragraphStarts.length}</span>
              <progress value={progress} max="100" aria-hidden="true" />
            </div>
            <label className="narration-option">
              <span className="narration-option-label">Voice</span>
              <select value={voice} onChange={(event) => applyVoicePreference(event.target.value)} aria-label="Narrator voice">
                {KOKORO_VOICES.map(([id, name, , gender]) => <option key={id} value={id}>{name} ({gender})</option>)}
              </select>
            </label>
            <label className="narration-option narration-speed">
              <span className="narration-option-label">Speed</span>
              <select value={playbackRate} onChange={(event) => applySpeedPreference(Number(event.target.value))} aria-label="Narration speed">
                {PLAYBACK_RATES.map((rate) => <option key={rate} value={rate}>{rate}x</option>)}
              </select>
            </label>
            {status === 'completed' && <span className="narration-completed" role="status">Completed</span>}
          </div>}
          <button className="narration-close" type="button" onClick={closeNarration} aria-label="Close narration" title="Close narration">×</button>
          <p className="narration-live-status" role="status" aria-live="polite">{error || `${articleTitle}: ${status}`}</p>
        </section>
      ), document.body)}
    </>
  );
}
