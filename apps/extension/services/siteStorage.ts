import { browser } from 'wxt/browser';

import type {
  ReadingPreferences,
} from '../types/preferences';
import { DEFAULT_PREFERENCES } from '../constants/defaults';

export interface SitePreferences {
  origin: string;
  enabled: boolean;
  preferences: ReadingPreferences;
  updatedAt: number;
}

function getStorageKey(origin: string): string {
  return `lexiweb:site:${origin}`;
}

export async function getSitePreferences(
  origin: string
): Promise<SitePreferences | null> {
  const key = getStorageKey(origin);

  const result = await browser.storage.local.get(key);

  const settings = result[key] as SitePreferences | undefined;

  if (!settings) return null;

  return {
    ...settings,
    preferences: {
      ...DEFAULT_PREFERENCES,
      ...settings.preferences,
    },
  };
}

export async function saveSitePreferences(
  settings: SitePreferences
): Promise<void> {
  const key = getStorageKey(settings.origin);

  await browser.storage.local.set({
    [key]: settings,
  });
}

export async function removeSitePreferences(
  origin: string
): Promise<void> {
  await browser.storage.local.remove(
    getStorageKey(origin)
  );
}
