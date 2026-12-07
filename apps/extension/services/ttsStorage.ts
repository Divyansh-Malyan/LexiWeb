import { browser } from 'wxt/browser';

import { DEFAULT_NARRATION_PREFERENCES } from '../constants/tts';
import type { NarrationPreferences } from '../types/tts';

export const NARRATION_PREFERENCES_KEY = 'lexiwebNarrationPreferences';

export async function getNarrationPreferences(): Promise<NarrationPreferences> {
  const result = await browser.storage.local.get(NARRATION_PREFERENCES_KEY);
  const preferences = {
    ...DEFAULT_NARRATION_PREFERENCES,
    ...(result[NARRATION_PREFERENCES_KEY] as Partial<NarrationPreferences> | undefined),
  };
  if (!['af_heart', 'am_michael'].includes(preferences.voice)) {
    preferences.voice = 'af_heart';
    await saveNarrationPreferences(preferences);
  }
  return preferences;
}

export async function saveNarrationPreferences(
  preferences: NarrationPreferences
): Promise<void> {
  await browser.storage.local.set({ [NARRATION_PREFERENCES_KEY]: preferences });
}

export function subscribeNarrationPreferences(
  listener: (preferences: NarrationPreferences) => void
): () => void {
  const handleChange: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area !== 'local') return;
    const stored = changes[NARRATION_PREFERENCES_KEY]?.newValue as Partial<NarrationPreferences> | undefined;
    if (stored) listener({ ...DEFAULT_NARRATION_PREFERENCES, ...stored });
  };
  browser.storage.onChanged.addListener(handleChange);
  return () => browser.storage.onChanged.removeListener(handleChange);
}
