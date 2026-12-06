import { browser } from 'wxt/browser';

import { DEFAULT_NARRATION_PREFERENCES } from '../constants/tts';
import type { NarrationPreferences } from '../types/tts';

const NARRATION_PREFERENCES_KEY = 'lexiwebNarrationPreferences';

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
