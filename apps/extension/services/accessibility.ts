import { browser } from 'wxt/browser';

import type {
  ReadingPreferences,
} from '../types/preferences';

import { THEME_COLORS } from '../constants/themes';

import {
  generateReadingCSS,
} from '../utils/cssGenerator';

import {
  runThemeEngine,
  type ThemeConfig,
} from '../utils/themeEngine';
import {
  runReadingRuler,
  type ReadingRulerConfig,
} from '../utils/readingRuler';
import {
  runFocusMode,
  type FocusModeConfig,
} from '../utils/focusMode';
import { runInstantLookup } from '../utils/instantLookup';
import { installFloatingCardController, installFloatingCardGeometry } from '../utils/floatingCard';

// ==========================================
// Get active tab
// ==========================================

async function getActiveTabId(): Promise<number> {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (tab?.id === undefined) {
    throw new Error('No active tab found.');
  }

  return tab.id;
}

// ==========================================
// Read applied preferences
// ==========================================

async function readPreferences(
  tabId: number
): Promise<ReadingPreferences | null> {
  const [result] =
    await browser.scripting.executeScript({
      target: { tabId },

      func: () => {
        const style = document.getElementById(
          'lexiweb-reading-style'
        );

        return style?.dataset.preferences ?? null;
      },
    });

  if (typeof result?.result !== 'string') {
    return null;
  }

  try {
    return JSON.parse(
      result.result
    ) as ReadingPreferences;
  } catch {
    return null;
  }
}

// ==========================================
// Apply preferences
// ==========================================

export async function applyPreferences(
  preferences: ReadingPreferences
): Promise<void> {
  const tabId = await getActiveTabId();

  const previousPreferences =
    await readPreferences(tabId);

  const css = generateReadingCSS(preferences);

  const rulerConfig: ReadingRulerConfig | null =
    preferences.rulerEnabled
      ? {
          height: preferences.rulerHeight,
          opacity: preferences.rulerOpacity,
          color: preferences.rulerColor,
        }
      : null;

  const focusConfig: FocusModeConfig | null =
    preferences.focusEnabled
      ? {
          height: preferences.focusHeight,
          opacity: preferences.focusOpacity,
          color: preferences.focusColor,
          tracking: preferences.focusTracking,
        }
      : null;

  // Update typography.

  await browser.scripting.executeScript({
    target: { tabId },

    func: (cssContent: string) => {
      let style = document.getElementById(
        'lexiweb-reading-style'
      );

      if (!style) {
        style = document.createElement('style');
        style.id = 'lexiweb-reading-style';

        document.head.appendChild(style);
      }

      style.textContent = cssContent;
    },

    args: [css],
  });

  // Update overlay engines only when their own settings changed.

  if (
    !previousPreferences ||
    previousPreferences.rulerEnabled !== preferences.rulerEnabled ||
    previousPreferences.rulerHeight !== preferences.rulerHeight ||
    previousPreferences.rulerOpacity !== preferences.rulerOpacity ||
    previousPreferences.rulerColor !== preferences.rulerColor
  ) {
    await browser.scripting.executeScript({
      target: { tabId },
      func: runReadingRuler,
      args: [rulerConfig],
    });
  }

  if (!previousPreferences || previousPreferences.instantLookupEnabled !== preferences.instantLookupEnabled) {
    await browser.scripting.executeScript({
      target: { tabId },
      func: installFloatingCardGeometry,
    });
    await browser.scripting.executeScript({
      target: { tabId },
      func: installFloatingCardController,
    });
    await browser.scripting.executeScript({
      target: { tabId },
      func: runInstantLookup,
      args: [{ enabled: true, dictionaryEnabled: preferences.instantLookupEnabled }],
    });
  }

  if (
    !previousPreferences ||
    previousPreferences.focusEnabled !== preferences.focusEnabled ||
    previousPreferences.focusHeight !== preferences.focusHeight ||
    previousPreferences.focusOpacity !== preferences.focusOpacity ||
    previousPreferences.focusColor !== preferences.focusColor ||
    previousPreferences.focusTracking !== preferences.focusTracking
  ) {
    await browser.scripting.executeScript({
      target: { tabId },
      func: runFocusMode,
      args: [focusConfig],
    });
  }

  // Avoid reprocessing the entire DOM when
  // only typography preferences have changed.

  if (
    !previousPreferences ||
    previousPreferences.theme !== preferences.theme
  ) {
    const themeConfig: ThemeConfig | null =
      preferences.theme === 'original'
        ? null
        : {
            theme: preferences.theme,
            ...THEME_COLORS[preferences.theme],
          };

    await browser.scripting.executeScript({
      target: { tabId },

      func: runThemeEngine,

      args: [themeConfig],
    });
  }

  // Record preferences after successful application.

  await browser.scripting.executeScript({
    target: { tabId },

    func: (serialized: string) => {
      const style = document.getElementById(
        'lexiweb-reading-style'
      );

      if (style) {
        style.dataset.preferences = serialized;
      }
    },

    args: [JSON.stringify(preferences)],
  });
}

// ==========================================
// Get applied webpage preferences
// ==========================================

export async function getAppliedPreferences():
  Promise<ReadingPreferences | null> {
  const tabId = await getActiveTabId();

  return readPreferences(tabId);
}

// ==========================================
// Restore original appearance
// ==========================================

export async function resetAppearance(): Promise<void> {
  const tabId = await getActiveTabId();

  await browser.scripting.executeScript({ target: { tabId }, func: runInstantLookup, args: [null] });

  // Remove Focus Mode and all of its listeners.

  await browser.scripting.executeScript({
    target: { tabId },
    func: runFocusMode,
    args: [null],
  });

  // Remove the ruler and all of its listeners first.

  await browser.scripting.executeScript({
    target: { tabId },
    func: runReadingRuler,
    args: [null],
  });

  // Restore original webpage colours.

  await browser.scripting.executeScript({
    target: { tabId },

    func: runThemeEngine,

    args: [null],
  });

  // Remove typography overrides.

  await browser.scripting.executeScript({
    target: { tabId },

    func: () => {
      document
        .getElementById('lexiweb-reading-style')
        ?.remove();
    },
  });
}
