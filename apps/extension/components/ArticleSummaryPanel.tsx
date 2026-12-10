import { useCallback, useEffect, useRef, useState } from 'react';

import type { SummaryFormat } from '../types/ai';

interface Props {
  sourceText: string;
  onClose(): void;
}

type RuntimePort = {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
};

export default function ArticleSummaryPanel({ sourceText, onClose }: Props) {
  const [format, setFormat] = useState<SummaryFormat>('key_points');
  const [units, setUnits] = useState<string[]>([]);
  const [status, setStatus] = useState('Preparing article…');
  const [error, setError] = useState('');
  const [backendDone, setBackendDone] = useState(false);
  const portRef = useRef<RuntimePort | null>(null);
  const requestRef = useRef('');
  const animationRef = useRef<number | null>(null);
  const queueRef = useRef<Array<{ text: string; newUnit: boolean }>>([]);
  const unitsRef = useRef<string[]>([]);
  const backendDoneRef = useRef(false);
  const streamBufferRef = useRef('');
  const bodyRef = useRef<HTMLDivElement>(null);

  const publish = useCallback((next: string[]) => {
    const body = bodyRef.current;
    const follow = Boolean(body && body.scrollHeight - body.scrollTop - body.clientHeight < 48);
    unitsRef.current = next;
    setUnits([...next]);
    if (follow) requestAnimationFrame(() => bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }));
  }, []);

  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    animationRef.current = null;
    queueRef.current = [];
  }, []);

  const consume = useCallback(() => {
    if (animationRef.current !== null) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let lastFrame = 0;
    const frame = (time: number) => {
      const interval = backendDoneRef.current || queueRef.current.length > 2 ? 16 : 24;
      if (!reduced && time - lastFrame < interval) {
        animationRef.current = requestAnimationFrame(frame);
        return;
      }
      lastFrame = time;
      const item = queueRef.current[0];
      if (!item) {
        animationRef.current = null;
        if (backendDoneRef.current) setStatus('Complete');
        return;
      }
      const pieces = item.text.match(/\S+\s*/g) ?? [item.text];
      const batch = backendDoneRef.current ? 20 : queueRef.current.length > 6 ? 12 : queueRef.current.length > 2 ? 8 : 4;
      const take = reduced ? pieces.length : Math.min(batch, pieces.length);
      const revealed = pieces.slice(0, take).join('');
      item.text = pieces.slice(take).join('');
      const next = [...unitsRef.current];
      if (item.newUnit || next.length === 0) {
        next.push(revealed);
        item.newUnit = false;
      } else {
        next[next.length - 1] = (next[next.length - 1] ?? '') + revealed;
      }
      publish(next);
      if (!item.text) queueRef.current.shift();
      animationRef.current = requestAnimationFrame(frame);
    };
    animationRef.current = requestAnimationFrame(frame);
  }, [publish]);

  const start = useCallback((nextFormat: SummaryFormat) => {
    portRef.current?.disconnect();
    stopAnimation();
    unitsRef.current = [];
    backendDoneRef.current = false;
    streamBufferRef.current = '';
    setUnits([]);
    setError('');
    setBackendDone(false);
    setStatus('Checking local AI…');
    setFormat(nextFormat);
    const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { connect(options: { name: string }): RuntimePort } } }).chrome?.runtime;
    if (!runtime) {
      setError('Local AI is unavailable in this page.');
      return;
    }
    const requestId = crypto.randomUUID();
    requestRef.current = requestId;
    const port = runtime.connect({ name: 'lexiweb-ai' });
    portRef.current = port;
    port.onMessage.addListener((value: unknown) => {
      if (!value || typeof value !== 'object') return;
      const event = value as { type?: string; requestId?: string; state?: string; text?: string; message?: string; index?: number };
      if (event.requestId !== requestRef.current) return;
      if (event.type === 'state') setStatus(event.state === 'checking' ? 'Checking local AI…' : 'Preparing article…');
      if (event.type === 'progress' && event.message) setStatus(event.message);
      if (event.type === 'unit' && event.text) {
        queueRef.current.push({ text: event.text.trim(), newUnit: true });
        consume();
      }
      if (event.type === 'chunk' && event.text) {
        if (nextFormat === 'key_points') {
          streamBufferRef.current += event.text;
          const lines = streamBufferRef.current.split('\n');
          streamBufferRef.current = lines.pop() ?? '';
          lines.map((line) => line.trim()).filter(Boolean).forEach((line) => {
            queueRef.current.push({ text: line, newUnit: true });
          });
        } else {
          queueRef.current.push({ text: event.text, newUnit: unitsRef.current.length === 0 && queueRef.current.length === 0 });
        }
        consume();
      }
      if (event.type === 'done') {
        if (streamBufferRef.current.trim()) {
          queueRef.current.push({
            text: streamBufferRef.current.trim(),
            newUnit: nextFormat === 'key_points' || unitsRef.current.length === 0,
          });
          streamBufferRef.current = '';
          consume();
        }
        backendDoneRef.current = true;
        setBackendDone(true);
        setStatus(queueRef.current.length || animationRef.current !== null ? 'Finishing summary…' : 'Complete');
        port.disconnect();
        if (portRef.current === port) portRef.current = null;
      }
      if (event.type === 'cancelled') setStatus('Cancelled');
      if (event.type === 'error') {
        setError(event.message || 'Summarization failed.');
        port.disconnect();
        if (portRef.current === port) portRef.current = null;
      }
    });
    port.postMessage({ type: 'summarize', requestId, text: sourceText, format: nextFormat, progressive: true });
  }, [consume, sourceText, stopAnimation]);

  useEffect(() => {
    start('key_points');
    return () => {
      portRef.current?.postMessage({ type: 'cancel', requestId: requestRef.current });
      portRef.current?.disconnect();
      stopAnimation();
    };
  }, [start, stopAnimation]);

  const close = () => {
    portRef.current?.postMessage({ type: 'cancel', requestId: requestRef.current });
    portRef.current?.disconnect();
    stopAnimation();
    onClose();
  };
  const copyText = units.map((unit) => unit.trim()).filter(Boolean).join('\n\n');

  return (
    <aside className="article-summary-panel" aria-label="Article summary">
      <header className="summary-panel-header">
        <h2>Article summary</h2>
        <button type="button" aria-label="Close article summary" onClick={close}>×</button>
      </header>
      <div className="summary-format" aria-label="Summary format">
        <button type="button" aria-pressed={format === 'key_points'} onClick={() => format !== 'key_points' && start('key_points')}>Key points</button>
        <button type="button" aria-pressed={format === 'paragraph'} onClick={() => format !== 'paragraph' && start('paragraph')}>Paragraph</button>
      </div>
      <div ref={bodyRef} className="summary-panel-body" data-lexiweb-summary-content>
        {format === 'key_points' ? (
          <ul>{units.map((unit, index) => <li key={index}>{unit.replace(/^\s*[-*•]\s*/, '')}</li>)}</ul>
        ) : units.map((unit, index) => <p key={index}>{unit}</p>)}
      </div>
      <footer className="summary-panel-footer">
        <p className={error ? 'summary-error' : ''} aria-live="polite">{error || status}</p>
        <div>
          {error && <button type="button" onClick={() => start(format)}>Retry</button>}
          <button type="button" disabled={!copyText} onClick={() => void navigator.clipboard.writeText(copyText)}>Copy</button>
        </div>
        <span className="visually-hidden">{backendDone ? 'Summary generation finished.' : 'Summary generation in progress.'}</span>
      </footer>
    </aside>
  );
}
