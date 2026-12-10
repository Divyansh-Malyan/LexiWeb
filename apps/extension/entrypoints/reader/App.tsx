import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { browser } from 'wxt/browser';

import { DEFAULT_PREFERENCES } from '../../constants/defaults';
import { THEME_COLORS } from '../../constants/themes';
import {
  getReaderSession,
  getReaderSessionKey,
  removeReaderSession,
  updateReaderPreferences,
  updateReaderTocPreferences,
  resetReaderPreferences as resetStoredReaderPreferences,
} from '../../services/reader';
import { runReadingRuler } from '../../utils/readingRuler';
import { runFocusMode } from '../../utils/focusMode';
import { runInstantLookup } from '../../utils/instantLookup';
import { extractReaderArticleText } from '../../utils/articleSummary';
import { constrainSummaryPercent } from '../../utils/splitView';
import { installFloatingCardController, installFloatingCardGeometry } from '../../utils/floatingCard';
import type {
  FontFamily,
  ReadingPreferences,
  ReadingTheme,
  TextAlignment,
  RulerColor,
  FocusColor,
  FocusTracking,
} from '../../types/preferences';
import {
  DEFAULT_READER_TOC_PREFERENCES,
  type ReaderSession,
  type ReaderTocPreferences,
} from '../../types/reader';
import ReaderNarration from '../../components/ReaderNarration';
import ArticleSummaryPanel from '../../components/ArticleSummaryPanel';

import './App.css';

interface TocItem {
  id: string;
  label: string;
  level: number;
}

const FONT_OPTIONS: FontFamily[] = [
  'original', 'OpenDyslexic', 'Lexend', 'Arial', 'Verdana',
  'Tahoma', 'Georgia', 'system-ui',
];

const THEME_OPTIONS: ReadingTheme[] = [
  'original', 'light', 'cream', 'blue', 'green', 'dark',
];

function createReaderContent(content: string): {
  html: string;
  items: TocItem[];
} {
  const parser = new DOMParser();
  const documentValue = parser.parseFromString(content, 'text/html');
  const usedIds = new Set<string>();
  const items: TocItem[] = [];

  for (const heading of documentValue.querySelectorAll('h2, h3, h4, h5, h6')) {
    const label = heading.textContent?.replace(/\s+/g, ' ').trim();
    if (!label) continue;

    const base = label
      .toLocaleLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'section';
    let id = base;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    heading.id = id;
    items.push({
      id,
      label,
      level: Number(heading.tagName.slice(1)),
    });
  }

  return {
    html: documentValue.body.innerHTML,
    items,
  };
}

function formatPublishedDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(date);
}

function App() {
  const [session, setSession] = useState<ReaderSession | null>(null);
  const [preferences, setPreferences] = useState<ReadingPreferences>({
    ...DEFAULT_PREFERENCES,
  });
  const [tocPreferences, setTocPreferences] = useState<ReaderTocPreferences>({
    ...DEFAULT_READER_TOC_PREFERENCES,
  });
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [activeHeading, setActiveHeading] = useState('');
  const [imagesLoaded, setImagesLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [articleElement, setArticleElement] = useState<HTMLElement | null>(null);
  const [articleSummarySource, setArticleSummarySource] = useState<string | null>(null);
  const [summaryPercent, setSummaryPercent] = useState(40);
  const [tocExpanded, setTocExpanded] = useState(
    () => !window.matchMedia('(max-width: 900px)').matches
  );
  const toolbarRef = useRef<HTMLElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const articlePaneRef = useRef<HTMLDivElement>(null);
  const readerMainRef = useRef<HTMLElement>(null);
  const articlePositionRatio = useRef(0);
  const progressFrame = useRef<number | null>(null);
  const scrollSpyFrame = useRef<number | null>(null);
  const headingElements = useRef<HTMLElement[]>([]);
  const navigationTarget = useRef<string | null>(null);
  const preferenceRevision = useRef(0);
  const preferenceQueue = useRef<Promise<void>>(Promise.resolve());
  const updateArticleRef = useCallback((element: HTMLElement | null) => {
    articleRef.current = element;
    setArticleElement(element);
  }, []);

  const articleId = useMemo(
    () => new URLSearchParams(window.location.search).get('id') ?? '',
    []
  );

  const openArticleSummaryPanel = useCallback(() => {
    if (!articleRef.current || articleSummarySource) return;
    const toolbarBottom = toolbarRef.current?.getBoundingClientRect().bottom ?? 0;
    const articleRect = articleRef.current.getBoundingClientRect();
    const readableHeight = Math.max(1, window.innerHeight - toolbarBottom);
    const distance = Math.max(1, articleRef.current.scrollHeight - readableHeight);
    articlePositionRatio.current = Math.min(1, Math.max(0, (toolbarBottom - articleRect.top) / distance));
    const source = extractReaderArticleText(articleRef.current, session?.article.title);
    if (!source) return;
    setSummaryPercent(40);
    setArticleSummarySource(source);
    requestAnimationFrame(() => {
      const main = readerMainRef.current;
      const pane = articlePaneRef.current;
      if (!main || !pane) return;
      pane.scrollTop = articlePositionRatio.current * Math.max(0, pane.scrollHeight - pane.clientHeight);
      const toolbarHeight = toolbarRef.current?.getBoundingClientRect().height ?? 0;
      window.scrollTo({ top: main.getBoundingClientRect().top + window.scrollY - toolbarHeight });
    });
  }, [articleSummarySource, session?.article.title]);

  const closeArticleSummaryPanel = useCallback(() => {
    const pane = articlePaneRef.current;
    if (pane) {
      articlePositionRatio.current = pane.scrollTop / Math.max(1, pane.scrollHeight - pane.clientHeight);
    }
    setArticleSummarySource(null);
    requestAnimationFrame(() => {
      const article = articleRef.current;
      if (!article) return;
      const toolbarHeight = toolbarRef.current?.getBoundingClientRect().height ?? 0;
      const articleTop = article.getBoundingClientRect().top + window.scrollY;
      const distance = Math.max(0, article.scrollHeight - (window.innerHeight - toolbarHeight));
      window.scrollTo({ top: articleTop + articlePositionRatio.current * distance - toolbarHeight });
    });
  }, []);

  const resizeSummary = useCallback((clientX: number) => {
    const main = readerMainRef.current;
    if (!main) return;
    const rect = main.getBoundingClientRect();
    setSummaryPercent(constrainSummaryPercent(rect.width, rect.right, clientX));
  }, []);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 900px)');
    const handleLayoutChange = (event: MediaQueryListEvent) => {
      setTocExpanded(!event.matches);
    };
    query.addEventListener('change', handleLayoutChange);
    return () => query.removeEventListener('change', handleLayoutChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getReaderSession(articleId)
      .then((value) => {
        if (cancelled) return;
        if (!value) {
          setError('This Reader Mode article is missing or has expired. Open it again from the source webpage.');
          setStatus('error');
          return;
        }
        setSession(value);
        setPreferences({ ...DEFAULT_PREFERENCES, ...value.preferences });
        setTocPreferences({
          ...DEFAULT_READER_TOC_PREFERENCES,
          ...value.tocPreferences,
        });
        preferenceRevision.current = value.preferencesUpdatedAt ?? 0;
        document.documentElement.lang = value.article.language ?? 'en';
        document.title = `${value.article.title} · LexiWeb Reader`;
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setError('Reader Mode could not load this temporary article.');
          setStatus('error');
        }
      });
    return () => { cancelled = true; };
  }, [articleId]);

  useEffect(() => {
    installFloatingCardGeometry();
    installFloatingCardController();
    runInstantLookup({ enabled: true, dictionaryEnabled: preferences.instantLookupEnabled });
    return () => runInstantLookup(null);
  }, [preferences.instantLookupEnabled]);

  useEffect(() => {
    const sessionKey = getReaderSessionKey(articleId);
    const handleStorageChange: Parameters<
      typeof browser.storage.onChanged.addListener
    >[0] = (changes, areaName) => {
      if (areaName !== 'session') return;
      const nextSession = changes[sessionKey]?.newValue as ReaderSession | undefined;
      if (!nextSession) return;
      const revision = nextSession.preferencesUpdatedAt ?? 0;
      if (revision <= preferenceRevision.current) return;
      preferenceRevision.current = revision;
      setSession(nextSession);
      setPreferences({ ...DEFAULT_PREFERENCES, ...nextSession.preferences });
      setTocPreferences({
        ...DEFAULT_READER_TOC_PREFERENCES,
        ...nextSession.tocPreferences,
      });
    };
    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, [articleId]);

  const preparedContent = useMemo(
    () => createReaderContent(session?.article.content ?? ''),
    [session?.article.content]
  );

  const updateProgress = useCallback(() => {
    if (progressFrame.current !== null) return;
    progressFrame.current = requestAnimationFrame(() => {
      progressFrame.current = null;
      const article = articleRef.current;
      if (!article) return;
      const pane = articlePaneRef.current;
      if (articleSummarySource && pane) {
        const distance = Math.max(1, pane.scrollHeight - pane.clientHeight);
        setProgress(Math.round((Math.min(distance, pane.scrollTop) / distance) * 100));
        return;
      }
      const rect = article.getBoundingClientRect();
      const start = window.scrollY + rect.top;
      const distance = Math.max(1, article.scrollHeight - window.innerHeight + 120);
      const current = Math.min(distance, Math.max(0, window.scrollY - start + 80));
      setProgress(Math.round((current / distance) * 100));
    });
  }, [articleSummarySource]);

  const updateActiveHeading = useCallback(() => {
    scrollSpyFrame.current = null;
    const headings = headingElements.current;
    if (headings.length === 0) return;

    const lockedTarget = navigationTarget.current;
    if (lockedTarget) {
      setActiveHeading((current) => current === lockedTarget ? current : lockedTarget);
      return;
    }

    const activationLine = articleSummarySource
      ? (articlePaneRef.current?.getBoundingClientRect().top ?? 0) + 16
      : (toolbarRef.current?.getBoundingClientRect().bottom ?? 0) + 16;
    let nextActive = headings[0]?.id ?? '';

    for (const heading of headings) {
      if (heading.getBoundingClientRect().top > activationLine) break;
      nextActive = heading.id;
    }

    setActiveHeading((current) => current === nextActive ? current : nextActive);
  }, [articleSummarySource]);

  const scheduleActiveHeadingUpdate = useCallback(() => {
    if (scrollSpyFrame.current !== null) return;
    scrollSpyFrame.current = requestAnimationFrame(updateActiveHeading);
  }, [updateActiveHeading]);

  useEffect(() => {
    if (status !== 'ready') return;
    window.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', updateProgress, { passive: true });
    const article = articleRef.current;
    const pane = articlePaneRef.current;
    pane?.addEventListener('scroll', updateProgress, { passive: true });
    article?.addEventListener('load', updateProgress, true);
    updateProgress();
    return () => {
      window.removeEventListener('scroll', updateProgress);
      window.removeEventListener('resize', updateProgress);
      article?.removeEventListener('load', updateProgress, true);
      pane?.removeEventListener('scroll', updateProgress);
      if (progressFrame.current !== null) cancelAnimationFrame(progressFrame.current);
    };
  }, [status, updateProgress, preferences]);

  useEffect(() => {
    if (status !== 'ready' || preparedContent.items.length === 0) return;
    headingElements.current = preparedContent.items
      .map(({ id }) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);

    const selectHashTarget = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id || !headingElements.current.some((heading) => heading.id === id)) {
        navigationTarget.current = null;
        scheduleActiveHeadingUpdate();
        return;
      }
      navigationTarget.current = id;
      setActiveHeading(id);
    };
    const finishNavigation = () => {
      navigationTarget.current = null;
      scheduleActiveHeadingUpdate();
    };
    const interruptNavigation = () => {
      if (!navigationTarget.current) return;
      finishNavigation();
    };

    const article = articleRef.current;
    const toolbar = toolbarRef.current;
    const handleLayoutChange = () => {
      if (toolbar) {
        const toolbarOffset = toolbar.getBoundingClientRect().bottom + 16;
        document.documentElement.style.setProperty(
          '--reader-toolbar-offset',
          `${toolbarOffset}px`
        );
        document.documentElement.style.setProperty(
          '--reader-toolbar-height',
          `${toolbar.getBoundingClientRect().height}px`
        );
      }
      scheduleActiveHeadingUpdate();
    };
    const resizeObserver = new ResizeObserver(handleLayoutChange);
    if (article) resizeObserver.observe(article);
    if (toolbar) resizeObserver.observe(toolbar);

    const pane = articlePaneRef.current;
    window.addEventListener('scroll', scheduleActiveHeadingUpdate, { passive: true });
    pane?.addEventListener('scroll', scheduleActiveHeadingUpdate, { passive: true });
    window.addEventListener('resize', handleLayoutChange, { passive: true });
    window.addEventListener('scrollend', finishNavigation);
    window.addEventListener('hashchange', selectHashTarget);
    window.addEventListener('wheel', interruptNavigation, { passive: true });
    window.addEventListener('pointerdown', interruptNavigation, { passive: true });
    window.addEventListener('keydown', interruptNavigation);
    article?.addEventListener('load', scheduleActiveHeadingUpdate, true);

    selectHashTarget();
    handleLayoutChange();
    void document.fonts.ready.then(handleLayoutChange);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('scroll', scheduleActiveHeadingUpdate);
      pane?.removeEventListener('scroll', scheduleActiveHeadingUpdate);
      window.removeEventListener('resize', handleLayoutChange);
      window.removeEventListener('scrollend', finishNavigation);
      window.removeEventListener('hashchange', selectHashTarget);
      window.removeEventListener('wheel', interruptNavigation);
      window.removeEventListener('pointerdown', interruptNavigation);
      window.removeEventListener('keydown', interruptNavigation);
      article?.removeEventListener('load', scheduleActiveHeadingUpdate, true);
      if (scrollSpyFrame.current !== null) cancelAnimationFrame(scrollSpyFrame.current);
      scrollSpyFrame.current = null;
      headingElements.current = [];
      navigationTarget.current = null;
      document.documentElement.style.removeProperty('--reader-toolbar-offset');
      document.documentElement.style.removeProperty('--reader-toolbar-height');
    };
  }, [articleSummarySource, preparedContent, scheduleActiveHeadingUpdate, status]);

  function handleTocNavigation(id: string) {
    navigationTarget.current = id;
    setActiveHeading(id);
  }

  useEffect(() => {
    runReadingRuler(
      preferences.rulerEnabled
        ? {
            height: preferences.rulerHeight,
            opacity: preferences.rulerOpacity,
            color: preferences.rulerColor,
            zIndex: 11,
          }
        : null
    );
  }, [
    preferences.rulerEnabled,
    preferences.rulerHeight,
    preferences.rulerOpacity,
    preferences.rulerColor,
  ]);

  useEffect(() => {
    runFocusMode(
      preferences.focusEnabled
        ? {
            height: preferences.focusHeight,
            opacity: preferences.focusOpacity,
            color: preferences.focusColor,
            tracking: preferences.focusTracking,
            zIndex: 10,
            topInset: 58,
          }
        : null,
      () => updatePreference('focusEnabled', false)
    );
  }, [
    preferences.focusEnabled,
    preferences.focusHeight,
    preferences.focusOpacity,
    preferences.focusColor,
    preferences.focusTracking,
  ]);

  useEffect(() => () => {
    runReadingRuler(null);
    runFocusMode(null);
  }, []);

  function updatePreference<K extends keyof ReadingPreferences>(
    key: K,
    value: ReadingPreferences[K]
  ) {
    setPreferences((current) => {
      const updated = { ...current, [key]: value };
      const revision = Math.max(Date.now(), preferenceRevision.current + 1);
      preferenceRevision.current = revision;
      preferenceQueue.current = preferenceQueue.current
        .catch(() => {})
        .then(async () => {
          await updateReaderPreferences(articleId, updated, revision);
        });
      return updated;
    });
  }

  function updateTocPreference<K extends keyof ReaderTocPreferences>(
    key: K,
    value: ReaderTocPreferences[K]
  ) {
    setTocPreferences((current) => {
      const updated = { ...current, [key]: value };
      const revision = Math.max(Date.now(), preferenceRevision.current + 1);
      preferenceRevision.current = revision;
      preferenceQueue.current = preferenceQueue.current
        .catch(() => {})
        .then(async () => {
          await updateReaderTocPreferences(articleId, updated, revision);
        });
      return updated;
    });
  }

  function resetReaderPreferences() {
    const defaults = { ...DEFAULT_PREFERENCES };
    const tocDefaults = { ...DEFAULT_READER_TOC_PREFERENCES };
    setPreferences(defaults);
    setTocPreferences(tocDefaults);
    const revision = Math.max(Date.now(), preferenceRevision.current + 1);
    preferenceRevision.current = revision;
    preferenceQueue.current = preferenceQueue.current
      .catch(() => {})
      .then(async () => {
        await resetStoredReaderPreferences(
          articleId,
          defaults,
          tocDefaults,
          revision
        );
      });
  }

  function toggleImages() {
    const article = articleRef.current;
    if (!article) return;
    for (const image of article.querySelectorAll('img[data-reader-src]')) {
      const source = image.getAttribute('data-reader-src');
      if (!source) continue;
      if (imagesLoaded) image.removeAttribute('src');
      else image.setAttribute('src', source);
    }
    setImagesLoaded((loaded) => !loaded);
  }

  async function closeReader() {
    await removeReaderSession(articleId).catch(() => {});
    const tab = await browser.tabs.getCurrent();
    if (tab?.id !== undefined) await browser.tabs.remove(tab.id);
    else window.close();
  }

  if (status === 'loading') {
    return <main className="reader-state"><h1>LexiWeb Reader</h1><p>Preparing your article…</p></main>;
  }

  if (status === 'error' || !session) {
    return (
      <main className="reader-state">
        <div className="reader-logo">L.</div>
        <h1>Reader Mode unavailable</h1>
        <p>{error}</p>
        <button type="button" onClick={() => void closeReader()}>Close reader</button>
      </main>
    );
  }

  const theme = preferences.theme === 'original'
    ? { background: '#faf9f5', text: '#263d32', link: '#315b49' }
    : THEME_COLORS[preferences.theme];
  const hostname = new URL(session.article.sourceUrl).hostname;
  const fontFamily = preferences.fontFamily === 'original'
    ? 'Georgia, serif'
    : preferences.fontFamily === 'system-ui'
      ? 'system-ui'
      : `"${preferences.fontFamily}", sans-serif`;
  const tocFontFamily = tocPreferences.tocMatchArticleTypography
    ? fontFamily
    : tocPreferences.tocFontFamily === 'original'
      ? 'system-ui'
      : tocPreferences.tocFontFamily === 'system-ui'
        ? 'system-ui'
        : `"${tocPreferences.tocFontFamily}", sans-serif`;
  const readerStyle = {
    '--reader-background': theme.background,
    '--reader-text': theme.text,
    '--reader-link': theme.link,
    '--reader-font': fontFamily,
    '--reader-font-size': `${preferences.fontSize}px`,
    '--reader-line-height': String(preferences.lineHeight),
    '--reader-letter-spacing': `${preferences.letterSpacing}px`,
    '--reader-word-spacing': `${preferences.wordSpacing}px`,
    '--reader-width': preferences.readingWidthEnabled
      ? `${preferences.readingWidth}ch`
      : '78ch',
    '--reader-align': preferences.textAlignment === 'original'
      ? 'left'
      : preferences.textAlignment,
    '--toc-width': `${tocPreferences.tocWidth}px`,
    '--toc-font': tocFontFamily,
    '--toc-font-size': `${tocPreferences.tocMatchArticleTypography
      ? preferences.fontSize
      : tocPreferences.tocFontSize}px`,
    '--toc-line-height': String(tocPreferences.tocMatchArticleTypography
      ? preferences.lineHeight
      : tocPreferences.tocLineHeight),
    '--toc-letter-spacing': `${tocPreferences.tocMatchArticleTypography
      ? preferences.letterSpacing
      : tocPreferences.tocLetterSpacing}px`,
    '--toc-word-spacing': `${tocPreferences.tocMatchArticleTypography
      ? preferences.wordSpacing
      : tocPreferences.tocWordSpacing}px`,
  } as React.CSSProperties;

  return (
    <div className="reader-page" style={readerStyle}>
      <div className="progress-track" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>

      <header ref={toolbarRef} className="reader-toolbar">
        <a className="reader-brand" href="#article-start" aria-label="Back to article start">
          <span>L.</span> LexiWeb Reader
        </a>
        <span className="progress-label" aria-label={`${progress}% read`}>{progress}%</span>
        <div className="toolbar-actions">
            <ReaderNarration article={articleElement} articleTitle={session.article.title} />
          <button type="button" onClick={openArticleSummaryPanel}>
            Summarize article
          </button>
          <button
            type="button"
            aria-expanded={settingsOpen}
            aria-controls="reader-settings-panel"
            onClick={() => setSettingsOpen((open) => !open)}
          >
            Settings
          </button>
          {preparedContent.items.length > 0 && (
            <button
              type="button"
              aria-pressed={tocPreferences.tocVisible}
              onClick={() => updateTocPreference('tocVisible', !tocPreferences.tocVisible)}
            >
              {tocPreferences.tocVisible ? 'Hide contents' : 'Show contents'}
            </button>
          )}
          <button type="button" onClick={toggleImages}>
            {imagesLoaded ? 'Hide external images' : 'Load external images'}
          </button>
          <a href={session.article.sourceUrl} target="_blank" rel="noopener noreferrer">Open original</a>
          <button type="button" onClick={() => void closeReader()}>Close</button>
        </div>
      </header>

      {settingsOpen && (
        <aside
          id="reader-settings-panel"
          className="reader-settings-panel"
          aria-label="Reading settings"
        >
          <div className="settings-panel-header">
            <h2>Reading settings</h2>
            <button type="button" aria-label="Close reading settings" onClick={() => setSettingsOpen(false)}>×</button>
          </div>
          <div className="settings-sections">
            <fieldset><legend>Typography</legend><div className="settings-grid">
              <label>Font<select value={preferences.fontFamily} onChange={(event) => updatePreference('fontFamily', event.target.value as FontFamily)}>{FONT_OPTIONS.map((font) => <option key={font} value={font}>{font === 'original' ? 'Reader serif' : font}</option>)}</select></label>
              <label>Alignment<select value={preferences.textAlignment} onChange={(event) => updatePreference('textAlignment', event.target.value as TextAlignment)}>{(['original', 'left', 'center', 'right'] as TextAlignment[]).map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}</select></label>
              <label>Font size <output>{preferences.fontSize}px</output><input type="range" min="12" max="32" value={preferences.fontSize} onChange={(event) => updatePreference('fontSize', Number(event.target.value))} /></label>
            </div></fieldset>

            <fieldset><legend>Spacing and reading width</legend><div className="settings-grid">
              <label>Line spacing <output>{preferences.lineHeight}</output><input type="range" min="1" max="3" step="0.1" value={preferences.lineHeight} onChange={(event) => updatePreference('lineHeight', Number(event.target.value))} /></label>
              <label>Letter spacing <output>{preferences.letterSpacing}px</output><input type="range" min="0" max="4" step="0.1" value={preferences.letterSpacing} onChange={(event) => updatePreference('letterSpacing', Number(event.target.value))} /></label>
              <label>Word spacing <output>{preferences.wordSpacing}px</output><input type="range" min="0" max="8" step="0.5" value={preferences.wordSpacing} onChange={(event) => updatePreference('wordSpacing', Number(event.target.value))} /></label>
              <label>Reading width <output>{preferences.readingWidth}ch</output><input type="range" min="35" max="100" step="5" value={preferences.readingWidth} disabled={!preferences.readingWidthEnabled} onChange={(event) => updatePreference('readingWidth', Number(event.target.value))} /></label>
              <label className="check-setting"><input type="checkbox" checked={preferences.readingWidthEnabled} onChange={(event) => updatePreference('readingWidthEnabled', event.target.checked)} /> Limit reading width</label>
              <label className="check-setting"><input type="checkbox" checked={preferences.centerReadingContent} onChange={(event) => updatePreference('centerReadingContent', event.target.checked)} /> Center article</label>
            </div></fieldset>

            <fieldset><legend>Themes</legend><div className="settings-grid">
              <label>Reading theme<select value={preferences.theme} onChange={(event) => updatePreference('theme', event.target.value as ReadingTheme)}>{THEME_OPTIONS.map((themeOption) => <option key={themeOption} value={themeOption}>{themeOption}</option>)}</select></label>
            </div></fieldset>

            <fieldset><legend>Reading tools</legend><div className="settings-grid">
              <label className="check-setting"><input type="checkbox" checked={preferences.rulerEnabled} onChange={(event) => updatePreference('rulerEnabled', event.target.checked)} /> Reading ruler</label>
              <label>Ruler height <output>{preferences.rulerHeight}px</output><input type="range" min="20" max="100" step="2" value={preferences.rulerHeight} disabled={!preferences.rulerEnabled} onChange={(event) => updatePreference('rulerHeight', Number(event.target.value))} /></label>
              <label>Ruler opacity <output>{preferences.rulerOpacity}%</output><input type="range" min="10" max="70" step="5" value={preferences.rulerOpacity} disabled={!preferences.rulerEnabled} onChange={(event) => updatePreference('rulerOpacity', Number(event.target.value))} /></label>
              <label>Ruler colour<select value={preferences.rulerColor} disabled={!preferences.rulerEnabled} onChange={(event) => updatePreference('rulerColor', event.target.value as RulerColor)}>{(['yellow', 'green', 'blue', 'pink', 'purple'] as RulerColor[]).map((color) => <option key={color} value={color}>{color}</option>)}</select></label>
              <label className="check-setting"><input type="checkbox" checked={preferences.focusEnabled} onChange={(event) => updatePreference('focusEnabled', event.target.checked)} /> Focus Mode</label>
              <label className="check-setting"><input type="checkbox" checked={preferences.instantLookupEnabled} onChange={(event) => updatePreference('instantLookupEnabled', event.target.checked)} /> Instant Word Lookup</label>
              <label>Focus height <output>{preferences.focusHeight}px</output><input type="range" min="40" max="400" step="10" value={preferences.focusHeight} disabled={!preferences.focusEnabled} onChange={(event) => updatePreference('focusHeight', Number(event.target.value))} /></label>
              <label>Dimming <output>{preferences.focusOpacity}%</output><input type="range" min="0" max="90" step="5" value={preferences.focusOpacity} disabled={!preferences.focusEnabled} onChange={(event) => updatePreference('focusOpacity', Number(event.target.value))} /></label>
              <label>Overlay<select value={preferences.focusColor} disabled={!preferences.focusEnabled} onChange={(event) => updatePreference('focusColor', event.target.value as FocusColor)}><option value="black">Black</option><option value="white">White</option></select></label>
              <label>Tracking<select value={preferences.focusTracking} disabled={!preferences.focusEnabled} onChange={(event) => updatePreference('focusTracking', event.target.value as FocusTracking)}><option value="mouse">Follow mouse</option><option value="fixed">Fixed</option><option value="keyboard">Keyboard arrows</option></select></label>
            </div></fieldset>

            <fieldset><legend>Table of contents</legend><div className="settings-grid">
              <label className="check-setting"><input type="checkbox" checked={tocPreferences.tocVisible} onChange={(event) => updateTocPreference('tocVisible', event.target.checked)} /> Show contents</label>
              <label className="check-setting"><input type="checkbox" checked={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocMatchArticleTypography', event.target.checked)} /> Match article typography</label>
              <label>TOC font<select value={tocPreferences.tocFontFamily} disabled={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocFontFamily', event.target.value as FontFamily)}>{FONT_OPTIONS.map((font) => <option key={font} value={font}>{font === 'original' ? 'System font' : font}</option>)}</select></label>
              <label>Font size <output>{tocPreferences.tocFontSize}px</output><input type="range" min="12" max="28" value={tocPreferences.tocFontSize} disabled={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocFontSize', Number(event.target.value))} /></label>
              <label>Line spacing <output>{tocPreferences.tocLineHeight}</output><input type="range" min="1" max="2.5" step="0.1" value={tocPreferences.tocLineHeight} disabled={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocLineHeight', Number(event.target.value))} /></label>
              <label>Sidebar width <output>{tocPreferences.tocWidth}px</output><input type="range" min="180" max="400" step="10" value={tocPreferences.tocWidth} onChange={(event) => updateTocPreference('tocWidth', Number(event.target.value))} /></label>
              <label>Letter spacing <output>{tocPreferences.tocLetterSpacing}px</output><input type="range" min="0" max="4" step="0.1" value={tocPreferences.tocLetterSpacing} disabled={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocLetterSpacing', Number(event.target.value))} /></label>
              <label>Word spacing <output>{tocPreferences.tocWordSpacing}px</output><input type="range" min="0" max="8" step="0.5" value={tocPreferences.tocWordSpacing} disabled={tocPreferences.tocMatchArticleTypography} onChange={(event) => updateTocPreference('tocWordSpacing', Number(event.target.value))} /></label>
            </div></fieldset>
          </div>
          <button type="button" className="reset-settings" onClick={resetReaderPreferences}>Reset reader settings</button>
        </aside>
      )}

      <div className={`reader-layout ${articleSummarySource ? 'summary-open' : ''} ${
        !tocPreferences.tocVisible || preparedContent.items.length === 0
          ? 'toc-hidden'
          : ''
      }`}>
        {tocPreferences.tocVisible && preparedContent.items.length > 0 && (
          <aside className="reader-toc">
            <details
              open={tocExpanded}
              onToggle={(event) => setTocExpanded(event.currentTarget.open)}
            >
              <summary>Contents</summary>
              <nav aria-label="Article contents">
                {preparedContent.items.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className={activeHeading === item.id ? 'active' : ''}
                    style={{ paddingInlineStart: `${Math.max(0, item.level - 2) * 12}px` }}
                    onClick={() => handleTocNavigation(item.id)}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </details>
          </aside>
        )}

        <main
          ref={readerMainRef}
          className="reader-main"
          style={articleSummarySource ? { '--summary-pane-percent': `${summaryPercent}%` } as React.CSSProperties : undefined}
        >
          <div ref={articlePaneRef} className="reader-article-pane">
            <section className="article-header" id="article-start">
            <p className="article-source">{session.article.siteName ?? hostname}</p>
            <h1>{session.article.title}</h1>
            {session.article.excerpt && <p className="article-excerpt">{session.article.excerpt}</p>}
            <div className="article-meta">
              {session.article.byline && <span>{session.article.byline}</span>}
              {formatPublishedDate(session.article.publishedTime) && (
                <span>{formatPublishedDate(session.article.publishedTime)}</span>
              )}
              <span>{session.article.estimatedReadingMinutes} min read (estimate)</span>
              <span>{session.article.wordCount.toLocaleString()} words</span>
            </div>
            </section>

            <article
              ref={updateArticleRef}
              className={`reader-article ${preferences.centerReadingContent ? '' : 'not-centered'}`}
              dangerouslySetInnerHTML={{ __html: preparedContent.html }}
            />
          </div>
          {articleSummarySource && (
            <>
              <div
                className="summary-divider"
                role="separator"
                aria-label="Resize article summary"
                aria-orientation="vertical"
                aria-valuemin={25}
                aria-valuemax={55}
                aria-valuenow={Math.round(summaryPercent)}
                tabIndex={0}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  resizeSummary(event.clientX);
                }}
                onPointerMove={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeSummary(event.clientX);
                }}
                onPointerUp={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && event.currentTarget.releasePointerCapture(event.pointerId)}
                onPointerCancel={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && event.currentTarget.releasePointerCapture(event.pointerId)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const step = event.shiftKey ? 1 : 3;
                  setSummaryPercent((value) => Math.min(55, Math.max(25, value + (event.key === 'ArrowLeft' ? step : -step))));
                }}
              />
              <ArticleSummaryPanel sourceText={articleSummarySource} onClose={closeArticleSummaryPanel} />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
