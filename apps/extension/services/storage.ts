import { browser } from 'wxt/browser';
import { DEFAULT_PREFERENCES } from '../constants/defaults';
import type { ReadingPreferences } from '../types/preferences';

export type SettingsTab =
  | 'typography'
  | 'spacing'
  | 'themes'
  | 'tools';

export type ToolsTab = 'ruler' | 'focus' | 'lookup';

const STORAGE_KEY = 'lexiwebPreferences';
const TAB_KEY = 'lexiwebSettingsTab';
const TOOLS_TAB_KEY = 'lexiwebToolsTab';

export async function getPreferences(): Promise<ReadingPreferences> {
  const result = await browser.storage.local.get(STORAGE_KEY);

  return {
    ...DEFAULT_PREFERENCES,
    ...(result[STORAGE_KEY] as Partial<ReadingPreferences> | undefined),
  };
}

export async function savePreferences(
  preferences: ReadingPreferences
): Promise<void> {
  await browser.storage.local.set({
    [STORAGE_KEY]: preferences,
  });
}

export async function getSettingsTab(): Promise<SettingsTab> {
  const result = await browser.storage.local.get(TAB_KEY);
  const tab = result[TAB_KEY];

  if (
    tab === 'typography' ||
    tab === 'spacing' ||
    tab === 'themes' ||
    tab === 'tools'
  ) {
    return tab;
  }

  // Migrate the former top-level Ruler tab.
  if (tab === 'ruler') return 'tools';

  return 'typography';
}

export async function getToolsTab(): Promise<ToolsTab> {
  const result = await browser.storage.local.get(TOOLS_TAB_KEY);
  const tab = result[TOOLS_TAB_KEY];
  return tab === 'focus' || tab === 'lookup' ? tab : 'ruler';
}

export async function saveToolsTab(tab: ToolsTab): Promise<void> {
  await browser.storage.local.set({
    [TOOLS_TAB_KEY]: tab,
  });
}

export async function saveSettingsTab(
  tab: SettingsTab
): Promise<void> {
  await browser.storage.local.set({
    [TAB_KEY]: tab,
  });
}
