import {
  useState,
  useEffect,
  useRef,
  useCallback,
} from 'react';

import { browser } from 'wxt/browser';

import type {
  ReadingPreferences,
  FontFamily,
  ReadingTheme,
  TextAlignment,
  RulerColor,
  FocusColor,
  FocusTracking,
} from '../../types/preferences';

import { DEFAULT_PREFERENCES } from '../../constants/defaults';
import { THEME_COLORS } from '../../constants/themes';

import {
  applyPreferences,
  resetAppearance,
  getAppliedPreferences,
} from '../../services/accessibility';

import {
  getPreferences,
  savePreferences,
  getSettingsTab,
  saveSettingsTab,
  getToolsTab,
  saveToolsTab,
} from '../../services/storage';

import type {
  SettingsTab,
  ToolsTab,
} from '../../services/storage';

import {
  getSitePreferences,
  saveSitePreferences,
} from '../../services/siteStorage';

import {
  getSiteOrigin,
  hasSitePermission,
  requestSitePermission,
} from '../../services/sitePermissions';
import {
  getReaderArticleId,
  getReaderSession,
  getReaderSessionKey,
  openReaderMode,
  resetReaderPreferences as resetStoredReaderPreferences,
  updateReaderPreferences,
  updateReaderTocPreferences,
} from '../../services/reader';
import {
  DEFAULT_READER_TOC_PREFERENCES,
  type ReaderSession,
  type ReaderTocPreferences,
} from '../../types/reader';
import { openSelectionNarration } from '../../services/ttsSession';
import {
  cancelTtsModelInstall,
  DEFAULT_TTS_MODEL_STATE,
  getTtsModelState,
  installTtsModel,
  removeTtsModel,
  subscribeTtsModelState,
} from '../../services/ttsModelManager';
import {
  getNarrationPreferences,
  saveNarrationPreferences,
  subscribeNarrationPreferences,
} from '../../services/ttsStorage';
import { KOKORO_VOICES } from '../../constants/tts';
import type { TtsModelState } from '../../types/ttsModel';

import { useDebounce } from '../../hooks/useDebounce';

import RangeControl from '../../components/RangeControl';

import './App.css';

// ==========================================
// Available reading options
// ==========================================

const FONT_OPTIONS: FontFamily[] = [
  'original',
  'OpenDyslexic',
  'Lexend',
  'Arial',
  'Verdana',
  'Tahoma',
  'Georgia',
  'system-ui',
];

const THEME_OPTIONS: ReadingTheme[] = [
  'original',
  'light',
  'cream',
  'blue',
  'green',
  'dark',
];

const ALIGNMENT_OPTIONS: TextAlignment[] = [
  'original',
  'left',
  'center',
  'right',
];

const RULER_COLORS: {
  id: RulerColor;
  label: string;
  value: string;
}[] = [
  { id: 'yellow', label: 'Yellow', value: '#f4d35e' },
  { id: 'green', label: 'Green', value: '#83c5a0' },
  { id: 'blue', label: 'Blue', value: '#9bc5f5' },
  { id: 'pink', label: 'Pink', value: '#efb0c9' },
  { id: 'purple', label: 'Purple', value: '#b8a4ef' },
];

const FOCUS_COLORS: {
  id: FocusColor;
  label: string;
}[] = [
  { id: 'black', label: 'Black' },
  { id: 'white', label: 'White' },
];

const FOCUS_TRACKING_OPTIONS: {
  id: FocusTracking;
  label: string;
}[] = [
  { id: 'mouse', label: 'Follow mouse' },
  { id: 'fixed', label: 'Fixed position' },
  { id: 'keyboard', label: 'Keyboard arrows' },
];

const TABS: {
  id: SettingsTab;
  label: string;
}[] = [
  { id: 'typography', label: 'Text' },
  { id: 'spacing', label: 'Spacing' },
  { id: 'themes', label: 'Themes' },
  { id: 'tools', label: 'Tools' },
];

// ==========================================
// Compare reading preferences
// ==========================================

function arePreferencesEqual(
  first: ReadingPreferences,
  second: ReadingPreferences
): boolean {
  return (
    first.fontFamily === second.fontFamily &&
    first.fontSize === second.fontSize &&
    first.lineHeight === second.lineHeight &&
    first.letterSpacing === second.letterSpacing &&
    first.wordSpacing === second.wordSpacing &&
    first.textAlignment === second.textAlignment &&
    first.theme === second.theme &&
    first.rulerEnabled === second.rulerEnabled &&
    first.rulerHeight === second.rulerHeight &&
    first.rulerOpacity === second.rulerOpacity &&
    first.rulerColor === second.rulerColor &&
    first.focusEnabled === second.focusEnabled &&
    first.focusHeight === second.focusHeight &&
    first.focusOpacity === second.focusOpacity &&
    first.focusColor === second.focusColor &&
    first.focusTracking === second.focusTracking &&
    first.instantLookupEnabled === second.instantLookupEnabled &&
    first.readingWidthEnabled === second.readingWidthEnabled &&
    first.readingWidth === second.readingWidth &&
    first.centerReadingContent === second.centerReadingContent
  );
}

// ==========================================
// Main application
// ==========================================

function App() {

  // ========================================
  // Reading preferences
  // ========================================

  const [preferences, setPreferences] =
    useState<ReadingPreferences>({
      ...DEFAULT_PREFERENCES,
    });
  const [tocPreferences, setTocPreferences] =
    useState<ReaderTocPreferences>({
      ...DEFAULT_READER_TOC_PREFERENCES,
    });

  const [activeTab, setActiveTab] =
    useState<SettingsTab>('typography');

  const [activeToolsTab, setActiveToolsTab] =
    useState<ToolsTab>('ruler');

  // ========================================
  // Application state
  // ========================================

  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerSessionId, setReaderSessionId] = useState<string | null>(null);
  const [readerSourceHostname, setReaderSourceHostname] = useState('');
  const [modelState, setModelState] = useState<TtsModelState>(DEFAULT_TTS_MODEL_STATE);
  const [narratorVoice, setNarratorVoice] = useState('af_heart');

  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  // ========================================
  // Website-specific state
  // ========================================

  const [siteOrigin, setSiteOrigin] =
    useState<string | null>(null);

  const [rememberSite, setRememberSite] =
    useState(false);

  // ========================================
  // References
  // ========================================

  const preferencesRef = useRef<ReadingPreferences>({
    ...DEFAULT_PREFERENCES,
  });

  const enabledRef = useRef(false);

  const siteOriginRef =
    useRef<string | null>(null);

  const rememberSiteRef = useRef(false);

  const busyRef = useRef(false);

  const appliedPreferencesRef =
    useRef<ReadingPreferences | null>(null);

  const readerSessionIdRef = useRef<string | null>(null);
  const readerPreferenceRevision = useRef(0);

  // Browser operation queue

  const operationQueue = useRef<Promise<void>>(
    Promise.resolve()
  );

  // Storage operation queue

  const storageQueue = useRef<Promise<void>>(
    Promise.resolve()
  );

  useEffect(() => {
    void getTtsModelState().then(setModelState).catch(() => {});
    void getNarrationPreferences().then((value) => setNarratorVoice(value.voice)).catch(() => {});
    const unsubscribeModel = subscribeTtsModelState(setModelState);
    const unsubscribeNarration = subscribeNarrationPreferences((value) => setNarratorVoice(value.voice));
    return () => {
      unsubscribeModel();
      unsubscribeNarration();
    };
  }, []);

  async function updateNarratorVoice(voice: string) {
    const preferences = await getNarrationPreferences();
    const supported = voice === 'am_michael' ? voice : 'af_heart';
    setNarratorVoice(supported);
    await saveNarrationPreferences({ ...preferences, voice: supported });
  }

  async function handleRemoveNarrationModel() {
    if (!window.confirm('Remove the downloaded Kokoro model and narrator voices?')) return;
    setModelState(await removeTtsModel());
  }

  // ========================================
  // Debounced preferences
  // ========================================

  const debouncedPreferences =
    useDebounce(preferences, 150);

  // ========================================
  // Browser operation queue
  // ========================================

  const queueOperation = useCallback(
    (
      operation: () => Promise<void>
    ): Promise<void> => {
      const nextOperation = operationQueue.current
        .catch(() => {})
        .then(operation);

      operationQueue.current = nextOperation;

      return nextOperation;
    },
    []
  );

  // ========================================
  // Storage operation queue
  // ========================================

  const queueStorage = useCallback(
    (
      operation: () => Promise<void>
    ): Promise<void> => {
      const nextOperation = storageQueue.current
        .catch(() => {})
        .then(operation);

      storageQueue.current = nextOperation;

      return nextOperation;
    },
    []
  );

  // ========================================
  // Persist website-specific preferences
  // ========================================

  const persistCurrentSettings = useCallback(
    (
      currentPreferences: ReadingPreferences,
      isEnabled: boolean
    ): Promise<void> => {
      const origin = siteOriginRef.current;

      const snapshot = {
        ...currentPreferences,
      };

      const shouldRestore =
        isEnabled && rememberSiteRef.current;

      const updatedAt = Date.now();

      return queueStorage(async () => {
        // Fallback to global preferences.

        if (!origin) {
          await savePreferences(snapshot);
          return;
        }

        // Save website-specific preferences.

        await saveSitePreferences({
          origin,
          enabled: shouldRestore,
          preferences: snapshot,
          updatedAt,
        });
      });
    },
    [queueStorage]
  );

  // ========================================
  // Load website preferences on popup open
  // ========================================

  useEffect(() => {
    let cancelled = false;

    async function loadSettings() {
      try {
        const [tab] = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });

        const readerId = tab?.url
          ? getReaderArticleId(tab.url)
          : null;

        if (readerId) {
          const [readerSession, savedTab, savedToolsTab] = await Promise.all([
            getReaderSession(readerId),
            getSettingsTab(),
            getToolsTab(),
          ]);
          if (cancelled) return;
          readerSessionIdRef.current = readerId;
          setReaderSessionId(readerId);
          if (!readerSession) {
            setReaderSourceHostname('Article unavailable');
            setError('This Reader Mode article is missing or has expired.');
            return;
          }

          const readerPreferences = {
            ...DEFAULT_PREFERENCES,
            ...readerSession.preferences,
          };
          readerPreferenceRevision.current = readerSession.preferencesUpdatedAt ?? 0;
          preferencesRef.current = readerPreferences;
          enabledRef.current = false;
          siteOriginRef.current = null;
          setReaderSourceHostname(new URL(readerSession.article.sourceUrl).hostname);
          setPreferences(readerPreferences);
          setTocPreferences({
            ...DEFAULT_READER_TOC_PREFERENCES,
            ...readerSession.tocPreferences,
          });
          setActiveTab(savedTab);
          setActiveToolsTab(savedToolsTab);
          setSiteOrigin(null);
          setEnabled(false);
          setRememberSite(false);
          setStatus('Customizing current reader.');
          return;
        }

        const origin = tab?.url
          ? getSiteOrigin(tab.url)
          : null;

        // Load global preferences, website
        // preferences and permission status.

        const [
          globalPreferences,
          savedTab,
          savedToolsTab,
          siteSettings,
          permitted,
        ] = await Promise.all([
          getPreferences(),

          getSettingsTab(),

          getToolsTab(),

          origin
            ? getSitePreferences(origin)
            : Promise.resolve(null),

          origin
            ? hasSitePermission(origin)
            : Promise.resolve(false),
        ]);

        if (cancelled) return;

        // Website settings take priority.

        const savedPreferences: ReadingPreferences = {
          ...DEFAULT_PREFERENCES,
          ...globalPreferences,
          ...siteSettings?.preferences,
        };

        siteOriginRef.current = origin;
        rememberSiteRef.current = permitted;

        setSiteOrigin(origin);
        setRememberSite(permitted);

        preferencesRef.current =
          savedPreferences;

        setPreferences(savedPreferences);
        setActiveTab(savedTab);
        setActiveToolsTab(savedToolsTab);

        // Handle unsupported webpages.

        if (!origin) {
          setStatus(
            'This webpage is not supported.'
          );

          return;
        }

        // Detect actual webpage appearance.

        try {
          const applied =
            await getAppliedPreferences();

          if (cancelled) return;

          appliedPreferencesRef.current = applied;

          const shouldEnable =
            applied !== null ||
            Boolean(
              permitted && siteSettings?.enabled
            );

          enabledRef.current = shouldEnable;

          setEnabled(shouldEnable);

          if (applied) {
            setStatus(
              'Reading assistance active.'
            );
          } else if (shouldEnable) {
            setStatus(
              'Restoring website preferences...'
            );
          } else {
            setStatus(
              'Reading assistance disabled.'
            );
          }
        } catch {
          if (!cancelled) {
            setStatus(
              'Webpage status unavailable.'
            );
          }
        }
      } catch {
        if (!cancelled) {
          setError(
            'Unable to load website preferences.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadSettings();

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep popup state aligned with Focus Mode's webpage-level
  // Escape shortcut when the browser leaves the popup open.

  useEffect(() => {
    const handleStorageChange: Parameters<
      typeof browser.storage.onChanged.addListener
    >[0] = (changes, areaName) => {
      const readerId = readerSessionIdRef.current;
      if (areaName === 'session' && readerId) {
        const readerSession = changes[
          getReaderSessionKey(readerId)
        ]?.newValue as ReaderSession | undefined;
        if (!readerSession) return;
        const revision = readerSession.preferencesUpdatedAt ?? 0;
        if (revision <= readerPreferenceRevision.current) return;
        const nextPreferences = {
          ...DEFAULT_PREFERENCES,
          ...readerSession.preferences,
        };
        readerPreferenceRevision.current = revision;
        preferencesRef.current = nextPreferences;
        setPreferences(nextPreferences);
        setTocPreferences({
          ...DEFAULT_READER_TOC_PREFERENCES,
          ...readerSession.tocPreferences,
        });
        setStatus('Reader preferences updated.');
        return;
      }

      const origin = siteOriginRef.current;
      if (areaName !== 'local' || !origin) return;

      const change = changes[`lexiweb:site:${origin}`];
      const value = change?.newValue as {
        preferences?: Partial<ReadingPreferences>;
      } | undefined;

      if (
        value?.preferences?.focusEnabled !== false ||
        !preferencesRef.current.focusEnabled
      ) return;

      const updated = {
        ...preferencesRef.current,
        focusEnabled: false,
      };
      preferencesRef.current = updated;
      appliedPreferencesRef.current = appliedPreferencesRef.current
        ? { ...appliedPreferencesRef.current, focusEnabled: false }
        : null;
      setPreferences(updated);
      setStatus('Focus Mode exited.');
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  // ========================================
  // Automatically update the webpage
  // ========================================

  useEffect(() => {
    if (
      loading ||
      busy ||
      !enabled ||
      !siteOrigin
    ) {
      return;
    }

    // Wait until debounced preferences match
    // the latest selected preferences.

    if (
      !arePreferencesEqual(
        debouncedPreferences,
        preferencesRef.current
      )
    ) {
      return;
    }

    // Avoid applying identical preferences.

    if (
      appliedPreferencesRef.current &&
      arePreferencesEqual(
        appliedPreferencesRef.current,
        debouncedPreferences
      )
    ) {
      setStatus('Reading assistance active.');
      return;
    }

    let cancelled = false;

    queueOperation(async () => {
      if (
        cancelled ||
        !enabledRef.current ||
        busyRef.current
      ) {
        return;
      }

      // Skip outdated queued updates.

      if (
        !arePreferencesEqual(
          debouncedPreferences,
          preferencesRef.current
        )
      ) {
        return;
      }

      await applyPreferences(
        debouncedPreferences
      );

      appliedPreferencesRef.current = {
        ...debouncedPreferences,
      };
    })
      .then(() => {
        if (
          !cancelled &&
          enabledRef.current &&
          appliedPreferencesRef.current &&
          arePreferencesEqual(
            appliedPreferencesRef.current,
            preferencesRef.current
          )
        ) {
          setStatus(
            'Reading assistance active.'
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(
            'Unable to update this webpage.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    debouncedPreferences,
    enabled,
    loading,
    busy,
    siteOrigin,
    queueOperation,
  ]);

  // ========================================
  // Update individual reading preferences
  // ========================================

  function updatePreference<
    K extends keyof ReadingPreferences
  >(
    key: K,
    value: ReadingPreferences[K]
  ) {
    if (busyRef.current) return;

    const updatedPreferences = {
      ...preferencesRef.current,
      [key]: value,
    };

    preferencesRef.current =
      updatedPreferences;

    setPreferences(updatedPreferences);

    setError('');

    const readerId = readerSessionIdRef.current;
    if (readerId) {
      const revision = Math.max(
        Date.now(),
        readerPreferenceRevision.current + 1
      );
      readerPreferenceRevision.current = revision;
      setStatus('Updating Reader Mode...');
      queueStorage(async () => {
        const updated = await updateReaderPreferences(
          readerId,
          updatedPreferences,
          revision
        );
        if (!updated) throw new Error('Reader session unavailable.');
      })
        .then(() => setStatus('Customizing current reader.'))
        .catch(() => setError('Unable to update Reader Mode preferences.'));
      return;
    }

    setStatus(
      enabledRef.current
        ? 'Updating webpage...'
        : 'Website preferences saved.'
    );

    persistCurrentSettings(
      updatedPreferences,
      enabledRef.current
    ).catch(() => {
      setError(
        'Unable to save website preferences.'
      );
    });
  }

  function updateTocPreference<K extends keyof ReaderTocPreferences>(
    key: K,
    value: ReaderTocPreferences[K]
  ) {
    const readerId = readerSessionIdRef.current;
    if (!readerId || busyRef.current) return;

    setTocPreferences((current) => {
      const updated = { ...current, [key]: value };
      const revision = Math.max(
        Date.now(),
        readerPreferenceRevision.current + 1
      );
      readerPreferenceRevision.current = revision;
      setStatus('Updating Reader Mode contents...');
      queueStorage(async () => {
        const saved = await updateReaderTocPreferences(
          readerId,
          updated,
          revision
        );
        if (!saved) throw new Error('Reader session unavailable.');
      })
        .then(() => setStatus('Customizing current reader.'))
        .catch(() => setError('Unable to update contents preferences.'));
      return updated;
    });
  }

  // ========================================
  // Change and remember settings tab
  // ========================================

  function handleTabChange(tab: SettingsTab) {
    setActiveTab(tab);

    saveSettingsTab(tab).catch(() => {
      setError(
        'Unable to save selected tab.'
      );
    });
  }

  function handleToolsTabChange(tab: ToolsTab) {
    setActiveToolsTab(tab);

    saveToolsTab(tab).catch(() => {
      setError('Unable to save selected tool.');
    });
  }

  // ========================================
  // Enable or disable reading assistance
  // ========================================

  async function handleToggle() {
    const origin = siteOriginRef.current;

    if (
      busyRef.current ||
      !origin
    ) {
      return;
    }

    busyRef.current = true;

    setBusy(true);
    setError('');
    setStatus('');

    try {
      if (enabledRef.current) {

        // ==================================
        // Disable reading assistance
        // ==================================

        enabledRef.current = false;

        setEnabled(false);

        // Save disabled state before removing
        // the currently applied webpage styles.

        await persistCurrentSettings(
          preferencesRef.current,
          false
        );

        await queueOperation(
          resetAppearance
        );

        appliedPreferencesRef.current = null;

        setStatus(
          'Original webpage appearance restored.'
        );

      } else {

        // ==================================
        // Enable reading assistance
        // ==================================

        // Request permission directly from
        // the user's toggle interaction.

        if (!rememberSiteRef.current) {
          const granted =
            await requestSitePermission(origin);

          rememberSiteRef.current = granted;

          setRememberSite(granted);
        }

        const currentPreferences = {
          ...preferencesRef.current,
        };

        // Apply the selected preferences.

        await queueOperation(() =>
          applyPreferences(currentPreferences)
        );

        appliedPreferencesRef.current =
          currentPreferences;

        enabledRef.current = true;

        setEnabled(true);

        // Remember website-specific settings.

        await persistCurrentSettings(
          currentPreferences,
          true
        );

        setStatus(
          rememberSiteRef.current
            ? 'Website preferences remembered.'
            : 'Reading assistance enabled temporarily.'
        );
      }
    } catch {
      setError(
        'Unable to update reading assistance.'
      );

      // Recover actual webpage state.

      try {
        const applied =
          await getAppliedPreferences();

        appliedPreferencesRef.current = applied;

        const actualEnabled =
          applied !== null;

        enabledRef.current =
          actualEnabled;

        setEnabled(actualEnabled);

        await persistCurrentSettings(
          preferencesRef.current,
          actualEnabled
        );
      } catch {
        setStatus(
          'Webpage status unavailable.'
        );
      }
    } finally {
      busyRef.current = false;

      setBusy(false);
    }
  }

  // ========================================
  // Remember an already active website
  // ========================================

  async function handleRememberSite() {
    const origin = siteOriginRef.current;

    if (
      !origin ||
      busyRef.current ||
      rememberSiteRef.current
    ) {
      return;
    }

    busyRef.current = true;

    setBusy(true);
    setError('');

    try {
      const granted =
        await requestSitePermission(origin);

      rememberSiteRef.current = granted;

      setRememberSite(granted);

      if (granted) {
        await persistCurrentSettings(
          preferencesRef.current,
          enabledRef.current
        );

        setStatus(
          'Website preferences remembered.'
        );
      } else {
        setStatus(
          'Website access was not granted.'
        );
      }
    } catch {
      setError(
        'Unable to remember this website.'
      );
    } finally {
      busyRef.current = false;

      setBusy(false);
    }
  }

  // ========================================
  // Restore default reading preferences
  // ========================================

  async function resetPreferences() {
    if (busyRef.current) return;

    const defaults = {
      ...DEFAULT_PREFERENCES,
    };

    preferencesRef.current = defaults;

    setPreferences(defaults);

    setError('');

    const readerId = readerSessionIdRef.current;
    if (readerId) {
      const tocDefaults = { ...DEFAULT_READER_TOC_PREFERENCES };
      setTocPreferences(tocDefaults);
      const revision = Math.max(
        Date.now(),
        readerPreferenceRevision.current + 1
      );
      readerPreferenceRevision.current = revision;
      setStatus('Resetting Reader Mode preferences...');
      try {
        await queueStorage(async () => {
          const updated = await resetStoredReaderPreferences(
            readerId,
            defaults,
            tocDefaults,
            revision
          );
          if (!updated) throw new Error('Reader session unavailable.');
        });
        setStatus('Reader Mode preferences reset.');
      } catch {
        setError('Unable to reset Reader Mode preferences.');
      }
      return;
    }

    setStatus(
      enabledRef.current
        ? 'Updating webpage...'
        : 'Default preferences restored.'
    );

    try {
      await persistCurrentSettings(
        defaults,
        enabledRef.current
      );
    } catch {
      setError(
        'Unable to reset website preferences.'
      );
    }
  }

  async function handleOpenReader() {
    if (readerLoading || !siteOriginRef.current) return;
    setReaderLoading(true);
    setError('');
    setStatus('Extracting article for Reader Mode...');

    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined || !tab.url || !getSiteOrigin(tab.url)) {
        throw new Error('Reader Mode is unavailable on this browser page.');
      }
      await openReaderMode(tab.id, tab.url, preferencesRef.current);
      setStatus('Reader Mode opened in a new tab.');
    } catch (readerError) {
      setError(
        readerError instanceof Error
          ? readerError.message
          : 'Unable to open Reader Mode for this page.'
      );
      setStatus('');
    } finally {
      setReaderLoading(false);
    }
  }

  async function handleReadSelection() {
    if (readerLoading) return;
    setReaderLoading(true);
    setError('');
    setStatus('Preparing selected text narration...');
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined || !tab.url || !getSiteOrigin(tab.url)) {
        throw new Error('Selected-text narration is unavailable on this browser page.');
      }
      await openSelectionNarration(tab.id, tab.url);
      setStatus('Narration opened in a persistent tab.');
    } catch (selectionError) {
      setError(selectionError instanceof Error
        ? selectionError.message
        : 'Unable to narrate the selected text.');
      setStatus('');
    } finally {
      setReaderLoading(false);
    }
  }

  // ========================================
  // Reading preview theme
  // ========================================

  const themeColors =
    preferences.theme === 'original'
      ? undefined
      : THEME_COLORS[preferences.theme];

  const hostname = siteOrigin
    ? new URL(siteOrigin).hostname
    : readerSessionId
      ? readerSourceHostname
      : 'Unsupported webpage';

  // ========================================
  // Loading screen
  // ========================================

  if (loading) {
    return (
      <main className="popup loading-screen">

        <h1>LexiWeb.</h1>

        <p role="status">
          Loading website preferences...
        </p>

      </main>
    );
  }

  // ========================================
  // Main interface
  // ========================================

  return (
    <main className="popup">

      {/* Header */}

      <header className="header">

        <div className="brand">

          <div className="brand-logo">
            L.
          </div>

          <div>
            <h1>
              LexiWeb<span>.</span>
            </h1>

            <p>Read at your own pace.</p>
          </div>

        </div>

        <button
          type="button"
          className="reset-icon"
          onClick={resetPreferences}
          aria-label="Reset reading preferences"
          title="Reset reading preferences"
          disabled={busy}
        >
          ↻
        </button>

      </header>

      {/* Context status */}

      {readerSessionId ? (
        <section className="reader-status-panel">
          <div className="reader-status-icon" aria-hidden="true">▤</div>
          <div>
            <h2>Reader Mode</h2>
            <p className="website-hostname" title={readerSourceHostname}>
              {readerSourceHostname}
            </p>
            <p className="site-status">Customizing current reader</p>
          </div>
        </section>
      ) : (
      <section className="activation-panel">

        <div className="activation-info">

          <h2>Reading assistance</h2>

          <p
            className="website-hostname"
            title={hostname}
          >
            {hostname}
          </p>

          <p className="site-status">

            {busy
              ? 'Updating webpage...'
              : !siteOrigin
                ? 'Website unavailable'
                : enabled
                  ? rememberSite
                    ? 'Active · Website remembered'
                    : 'Active · Temporary access'
                  : 'Reading assistance disabled'}

          </p>

          {enabled && !rememberSite && siteOrigin && (
            <button
              type="button"
              className="remember-site-button"
              onClick={handleRememberSite}
              disabled={busy}
            >
              Remember this website
            </button>
          )}

        </div>

        <button
          type="button"
          role="switch"
          aria-label="Reading assistance"
          aria-checked={enabled}
          className={`toggle-switch ${
            enabled ? 'enabled' : ''
          }`}
          onClick={handleToggle}
          disabled={busy || !siteOrigin}
        >
          <span className="toggle-thumb" />
        </button>

      </section>
      )}

      {/* Reader Mode is independent of reading assistance. */}

      {!readerSessionId && <button
        type="button"
        className="reader-mode-button"
        onClick={() => void handleOpenReader()}
        disabled={readerLoading || !siteOrigin}
      >
        <span aria-hidden="true">▤</span>
        <span>
          <strong>{readerLoading ? 'Preparing Reader Mode…' : 'Open Reader Mode'}</strong>
          <small>Read this article in a distraction-free tab</small>
        </span>
      </button>}

      {!readerSessionId && <button
        type="button"
        className="reader-mode-button"
        onClick={() => void handleReadSelection()}
        disabled={readerLoading || !siteOrigin}
      >
        <span aria-hidden="true">▶</span>
        <span>
          <strong>Read selected text</strong>
          <small>Continue listening after the popup closes</small>
        </span>
      </button>}

      <section className="ai-narration-panel" aria-label="AI narration setup">
        <div className="ai-narration-heading">
          <div><strong>AI Narration</strong><small>{modelState.stage}</small></div>
          {['INSTALLED', 'READY'].includes(modelState.lifecycle) && <span>Installed</span>}
        </div>
        {modelState.lifecycle === 'NOT_INSTALLED' && <>
          <p>Optional one-time Kokoro setup. Model files stay on this device. Expected download is several hundred MB.</p>
          <button type="button" onClick={() => void installTtsModel().then(setModelState)}>Enable AI narration</button>
        </>}
        {['DOWNLOADING', 'VERIFYING', 'CHECKING'].includes(modelState.lifecycle) && <>
          <progress value={modelState.percent ?? undefined} max="100" />
          <small>{modelState.percent === null ? 'Working…' : `${modelState.percent.toFixed(1)}%`} · {(modelState.downloadedBytes / 1024 / 1024).toFixed(1)} MB{modelState.totalBytes ? ` / ${(modelState.totalBytes / 1024 / 1024).toFixed(1)} MB` : ''}</small>
          {modelState.lifecycle === 'DOWNLOADING' && <button type="button" onClick={() => void cancelTtsModelInstall().then(setModelState)}>Cancel</button>}
          <p>Setup continues after this popup closes.</p>
        </>}
        {['INSTALLED', 'READY'].includes(modelState.lifecycle) && <div className="ai-narration-installed">
          <span>{(modelState.storageBytes / 1024 / 1024).toFixed(1)} MB stored</span>
          <label>Voice<select value={narratorVoice} onChange={(event) => void updateNarratorVoice(event.target.value)}>{KOKORO_VOICES.map((voice) => <option key={voice[0]} value={voice[0]}>{voice[1]} · {voice[3]}</option>)}</select></label>
          <button type="button" onClick={() => void handleRemoveNarrationModel()}>Remove model</button>
        </div>}
        {modelState.lifecycle === 'ERROR' && <><p role="alert">{modelState.error}</p><button type="button" onClick={() => void installTtsModel().then(setModelState)}>Retry setup</button></>}
      </section>

      {/* Persistent reading preview */}

      <section className="preview-section">

        <div className="preview-header">

          <h2 className="section-title">
            Live reading preview
          </h2>

          <span className="preview-info">
            {preferences.fontSize}px
          </span>

        </div>

        <div
          className="preview"
          tabIndex={0}
          aria-label="Reading preview"
          style={{
            fontFamily:
              preferences.fontFamily === 'original'
                ? undefined
                : preferences.fontFamily,

            fontSize:
              preferences.fontSize,

            lineHeight:
              preferences.lineHeight,

            letterSpacing:
              `${preferences.letterSpacing}px`,

            wordSpacing:
              `${preferences.wordSpacing}px`,

            textAlign:
              preferences.textAlignment === 'original'
                ? undefined
                : preferences.textAlignment,

            backgroundColor:
              themeColors?.background,

            color:
              themeColors?.text,

            maxWidth: preferences.readingWidthEnabled
              ? `min(100%, ${preferences.readingWidth}ch)`
              : undefined,

            marginInline: preferences.readingWidthEnabled &&
              preferences.centerReadingContent
                ? 'auto'
                : undefined,
          }}
        >
          Reading should be comfortable for everyone.
          Make the web adapt to the way you read.
        </div>

      </section>

      {/* Settings navigation */}

      <nav
        className="settings-tabs"
        aria-label="Reading settings"
      >

        {TABS.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={`tab-button ${
              activeTab === tab.id
                ? 'active'
                : ''
            }`}
            aria-pressed={
              activeTab === tab.id
            }
            onClick={() =>
              handleTabChange(tab.id)
            }
          >
            {tab.label}
          </button>
        ))}

      </nav>

      {/* Scrollable settings panel */}

      <section className="settings-panel">

        <fieldset
          className="settings-fieldset"
          aria-label="Reading preferences"
          disabled={busy}
        >

          {/* Typography tab */}

          {activeTab === 'typography' && (

            <div className="settings-group">

              <div className="select-control">

                <label htmlFor="font-family">
                  Font family
                </label>

                <select
                  id="font-family"
                  value={preferences.fontFamily}
                  onChange={(event) =>
                    updatePreference(
                      'fontFamily',
                      event.target.value as FontFamily
                    )
                  }
                >

                  {FONT_OPTIONS.map((font) => (
                    <option key={font} value={font}>
                      {font === 'original'
                        ? 'Original website font'
                        : font === 'system-ui'
                          ? 'System font'
                          : font}
                    </option>
                  ))}

                </select>

              </div>

              <RangeControl
                id="font-size"
                label="Font size"
                value={preferences.fontSize}
                min={12}
                max={32}
                unit="px"
                onChange={(value) =>
                  updatePreference(
                    'fontSize',
                    value
                  )
                }
              />

              <div className="select-control">

                <label htmlFor="alignment">
                  Text alignment
                </label>

                <select
                  id="alignment"
                  value={preferences.textAlignment}
                  onChange={(event) =>
                    updatePreference(
                      'textAlignment',
                      event.target.value as TextAlignment
                    )
                  }
                >

                  {ALIGNMENT_OPTIONS.map(
                    (alignment) => (
                      <option
                        key={alignment}
                        value={alignment}
                      >
                        {alignment
                          .charAt(0)
                          .toUpperCase() +
                          alignment.slice(1)}
                      </option>
                    )
                  )}

                </select>

              </div>

            </div>

          )}

          {/* Spacing tab */}

          {activeTab === 'spacing' && (

            <div className="settings-group">

              <RangeControl
                id="line-height"
                label="Line spacing"
                value={preferences.lineHeight}
                min={1}
                max={3}
                step={0.1}
                onChange={(value) =>
                  updatePreference(
                    'lineHeight',
                    value
                  )
                }
              />

              <RangeControl
                id="letter-spacing"
                label="Letter spacing"
                value={preferences.letterSpacing}
                min={0}
                max={4}
                step={0.1}
                unit="px"
                onChange={(value) =>
                  updatePreference(
                    'letterSpacing',
                    value
                  )
                }
              />

              <RangeControl
                id="word-spacing"
                label="Word spacing"
                value={preferences.wordSpacing}
                min={0}
                max={8}
                step={0.5}
                unit="px"
                onChange={(value) =>
                  updatePreference(
                    'wordSpacing',
                    value
                  )
                }
              />

              <div className="reading-width-section">

                <div className="ruler-toggle-row">
                  <div>
                    <span className="control-label">
                      Reading width
                    </span>
                    <p className="helper-text">
                      Limit long lines in suitable reading content.
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-label="Adjustable reading width"
                    aria-checked={preferences.readingWidthEnabled}
                    className={`toggle-switch ${
                      preferences.readingWidthEnabled ? 'enabled' : ''
                    }`}
                    onClick={() =>
                      updatePreference(
                        'readingWidthEnabled',
                        !preferences.readingWidthEnabled
                      )
                    }
                  >
                    <span className="toggle-thumb" />
                  </button>
                </div>

                <RangeControl
                  id="reading-width"
                  label="Maximum line width"
                  value={preferences.readingWidth}
                  min={35}
                  max={100}
                  step={5}
                  unit="ch"
                  minLabel="Narrow"
                  maxLabel="Wide"
                  disabled={!preferences.readingWidthEnabled}
                  onChange={(value) =>
                    updatePreference('readingWidth', value)
                  }
                />

                <label className="checkbox-control" htmlFor="center-reading-content">
                  <input
                    id="center-reading-content"
                    type="checkbox"
                    checked={preferences.centerReadingContent}
                    disabled={!preferences.readingWidthEnabled}
                    onChange={(event) =>
                      updatePreference(
                        'centerReadingContent',
                        event.target.checked
                      )
                    }
                  />
                  <span>Center reading content</span>
                </label>

              </div>

            </div>

          )}

          {/* Themes tab */}

          {activeTab === 'themes' && (

            <div className="settings-group">

              <div className="themes">

                {THEME_OPTIONS.map((theme) => (

                  <button
                    type="button"
                    key={theme}
                    className={`theme-button ${
                      preferences.theme === theme
                        ? 'selected'
                        : ''
                    }`}
                    aria-pressed={
                      preferences.theme === theme
                    }
                    onClick={() =>
                      updatePreference(
                        'theme',
                        theme
                      )
                    }
                  >

                    <span
                      className="theme-swatch"
                      style={{
                        background:
                          theme === 'original'
                            ? '#ffffff'
                            : THEME_COLORS[theme]
                                .background,

                        color:
                          theme === 'original'
                            ? '#222222'
                            : THEME_COLORS[theme]
                                .text,
                      }}
                    >
                      Aa
                    </span>

                    <span>
                      {theme}
                    </span>

                  </button>

                ))}

              </div>

              <p className="helper-text">
                Choose a background that feels
                comfortable for you.
              </p>

            </div>

          )}

          {/* Reading tools tab */}

          {activeTab === 'tools' && (

            <div className="settings-group tools-settings">

              <div className="tools-tabs" role="tablist" aria-label="Reading tools">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeToolsTab === 'ruler'}
                  className={activeToolsTab === 'ruler' ? 'active' : ''}
                  onClick={() => handleToolsTabChange('ruler')}
                >
                  Reading Ruler
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeToolsTab === 'focus'}
                  className={activeToolsTab === 'focus' ? 'active' : ''}
                  onClick={() => handleToolsTabChange('focus')}
                >
                  Focus Mode
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeToolsTab === 'lookup'}
                  className={activeToolsTab === 'lookup' ? 'active' : ''}
                  onClick={() => handleToolsTabChange('lookup')}
                >
                  Word Lookup
                </button>
              </div>

              {activeToolsTab === 'ruler' && (
                <div className="tool-controls ruler-settings">

              {!enabled && !readerSessionId && (
                <p className="ruler-disabled-note">
                  Turn on Reading assistance to show the ruler on this webpage.
                  Your ruler settings will still be saved.
                </p>
              )}

              <div className="ruler-toggle-row">
                <div>
                  <span className="control-label">
                    Reading ruler
                  </span>
                  <p className="helper-text">
                    Follow the pointer to keep your place.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-label="Reading ruler"
                  aria-checked={preferences.rulerEnabled}
                  className={`toggle-switch ${
                    preferences.rulerEnabled ? 'enabled' : ''
                  }`}
                  onClick={() =>
                    updatePreference(
                      'rulerEnabled',
                      !preferences.rulerEnabled
                    )
                  }
                >
                  <span className="toggle-thumb" />
                </button>
              </div>

              <RangeControl
                id="ruler-height"
                label="Ruler height"
                value={preferences.rulerHeight}
                min={20}
                max={100}
                step={2}
                unit="px"
                onChange={(value) =>
                  updatePreference('rulerHeight', value)
                }
              />

              <RangeControl
                id="ruler-opacity"
                label="Opacity"
                value={preferences.rulerOpacity}
                min={10}
                max={70}
                step={5}
                unit="%"
                onChange={(value) =>
                  updatePreference('rulerOpacity', value)
                }
              />

              <div className="ruler-color-control">
                <span id="ruler-color-label" className="control-label">
                  Colour
                </span>

                <div
                  className="ruler-colors"
                  role="group"
                  aria-labelledby="ruler-color-label"
                >
                  {RULER_COLORS.map((color) => (
                    <button
                      type="button"
                      key={color.id}
                      className={`ruler-color-button ${
                        preferences.rulerColor === color.id
                          ? 'selected'
                          : ''
                      }`}
                      aria-label={`${color.label} ruler colour`}
                      aria-pressed={preferences.rulerColor === color.id}
                      title={color.label}
                      onClick={() =>
                        updatePreference('rulerColor', color.id)
                      }
                    >
                      <span
                        className="ruler-color-swatch"
                        style={{ backgroundColor: color.value }}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </div>

                </div>
              )}

              {activeToolsTab === 'focus' && (
                <div className="tool-controls focus-settings">

                  {!enabled && !readerSessionId && (
                    <p className="ruler-disabled-note">
                      Turn on Reading assistance to show Focus Mode on this webpage.
                      Your Focus Mode settings will still be saved.
                    </p>
                  )}

                  <div className="ruler-toggle-row">
                    <div>
                      <span className="control-label">Focus Mode</span>
                      <p className="helper-text">
                        Dim distractions around a clear reading window.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Focus Mode"
                      aria-checked={preferences.focusEnabled}
                      className={`toggle-switch ${
                        preferences.focusEnabled ? 'enabled' : ''
                      }`}
                      onClick={() =>
                        updatePreference('focusEnabled', !preferences.focusEnabled)
                      }
                    >
                      <span className="toggle-thumb" />
                    </button>
                  </div>

                  <RangeControl
                    id="focus-height"
                    label="Reading window height"
                    value={preferences.focusHeight}
                    min={40}
                    max={400}
                    step={10}
                    unit="px"
                    onChange={(value) => updatePreference('focusHeight', value)}
                  />

                  <RangeControl
                    id="focus-opacity"
                    label="Dimming intensity"
                    value={preferences.focusOpacity}
                    min={0}
                    max={90}
                    step={5}
                    unit="%"
                    onChange={(value) => updatePreference('focusOpacity', value)}
                  />

                  <div className="focus-options-row">
                    <div className="select-control">
                      <label htmlFor="focus-color">Overlay colour</label>
                      <select
                        id="focus-color"
                        value={preferences.focusColor}
                        onChange={(event) =>
                          updatePreference('focusColor', event.target.value as FocusColor)
                        }
                      >
                        {FOCUS_COLORS.map((color) => (
                          <option key={color.id} value={color.id}>{color.label}</option>
                        ))}
                      </select>
                    </div>

                    <div className="select-control">
                      <label htmlFor="focus-tracking">Tracking</label>
                      <select
                        id="focus-tracking"
                        value={preferences.focusTracking}
                        onChange={(event) =>
                          updatePreference(
                            'focusTracking',
                            event.target.value as FocusTracking
                          )
                        }
                      >
                        {FOCUS_TRACKING_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>{option.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <p className="focus-instructions">
                    {preferences.focusTracking === 'keyboard'
                      ? 'Use ↑ and ↓ to move the window. Press Escape to exit Focus Mode.'
                      : preferences.focusTracking === 'fixed'
                        ? 'The reading window stays in place while you scroll. Press Escape to exit.'
                        : 'Move the pointer to guide the reading window. Press Escape to exit.'}
                  </p>

                </div>
              )}

              {activeToolsTab === 'lookup' && (
                <div className="tool-controls lookup-settings">
                  {!enabled && !readerSessionId && (
                    <p className="ruler-disabled-note">
                      Turn on Reading assistance to use word lookup on this webpage.
                    </p>
                  )}
                  <div className="ruler-toggle-row">
                    <div>
                      <span className="control-label">Instant Word Lookup</span>
                      <p className="helper-text">
                        Double-click a word to see its offline dictionary definition.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Instant Word Lookup"
                      aria-checked={preferences.instantLookupEnabled}
                      className={`toggle-switch ${preferences.instantLookupEnabled ? 'enabled' : ''}`}
                      onClick={() => updatePreference('instantLookupEnabled', !preferences.instantLookupEnabled)}
                    >
                      <span className="toggle-thumb" />
                    </button>
                  </div>
                </div>
              )}

              {readerSessionId && (
                <details className="reader-toc-popup-settings">
                  <summary>Table of contents</summary>
                  <div className="tool-controls">
                    <div className="ruler-toggle-row">
                      <div>
                        <span className="control-label">Show contents</span>
                        <p className="helper-text">Display the article outline beside the reader.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label="Show table of contents"
                        aria-checked={tocPreferences.tocVisible}
                        className={`toggle-switch ${tocPreferences.tocVisible ? 'enabled' : ''}`}
                        onClick={() => updateTocPreference('tocVisible', !tocPreferences.tocVisible)}
                      ><span className="toggle-thumb" /></button>
                    </div>
                    <label className="popup-check-setting">
                      <input
                        type="checkbox"
                        checked={tocPreferences.tocMatchArticleTypography}
                        onChange={(event) => updateTocPreference('tocMatchArticleTypography', event.target.checked)}
                      />
                      Match article typography
                    </label>
                    <div className="select-control">
                      <label htmlFor="toc-font">Contents font</label>
                      <select
                        id="toc-font"
                        value={tocPreferences.tocFontFamily}
                        disabled={tocPreferences.tocMatchArticleTypography}
                        onChange={(event) => updateTocPreference('tocFontFamily', event.target.value as FontFamily)}
                      >
                        {FONT_OPTIONS.map((font) => <option key={font} value={font}>{font === 'original' ? 'System font' : font}</option>)}
                      </select>
                    </div>
                    <RangeControl id="toc-font-size" label="Contents font size" value={tocPreferences.tocFontSize} min={12} max={28} step={1} unit="px" disabled={tocPreferences.tocMatchArticleTypography} onChange={(value) => updateTocPreference('tocFontSize', value)} />
                    <RangeControl id="toc-line-height" label="Contents line spacing" value={tocPreferences.tocLineHeight} min={1} max={2.5} step={0.1} disabled={tocPreferences.tocMatchArticleTypography} onChange={(value) => updateTocPreference('tocLineHeight', value)} />
                    <RangeControl id="toc-width" label="Contents width" value={tocPreferences.tocWidth} min={180} max={400} step={10} unit="px" onChange={(value) => updateTocPreference('tocWidth', value)} />
                    <RangeControl id="toc-letter-spacing" label="Contents letter spacing" value={tocPreferences.tocLetterSpacing} min={0} max={4} step={0.1} unit="px" disabled={tocPreferences.tocMatchArticleTypography} onChange={(value) => updateTocPreference('tocLetterSpacing', value)} />
                    <RangeControl id="toc-word-spacing" label="Contents word spacing" value={tocPreferences.tocWordSpacing} min={0} max={8} step={0.5} unit="px" disabled={tocPreferences.tocMatchArticleTypography} onChange={(value) => updateTocPreference('tocWordSpacing', value)} />
                  </div>
                </details>
              )}

            </div>

          )}

        </fieldset>

      </section>

      {/* Persistent bottom section */}

      <div className="bottom-section">

        <div
          className="feedback"
          aria-live="polite"
        >

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {status && !error && (
            <p className="status-message">
              {status}
            </p>
          )}

        </div>

        <footer className="footer">

          <span>
            <span className="privacy-dot" />
            Private &amp; local
          </span>

          <span>v0.1.0</span>

        </footer>

      </div>

    </main>
  );
}

export default App;
