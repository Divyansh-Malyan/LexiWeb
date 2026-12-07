import { browser } from 'wxt/browser';

import '../services/ttsModelCoordinator';
import { getSitePreferences } from '../services/siteStorage';
import { getSiteOrigin, hasSitePermission } from '../services/sitePermissions';
import { registerDictionaryLookup } from '../services/dictionaryLookup';

export default defineBackground(() => {
  registerDictionaryLookup();
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' || !tab.url) return;
    void restoreReadingAssistance(tabId, tab.url);
  });

  async function restoreReadingAssistance(tabId: number, url: string): Promise<void> {
    try {
      const origin = getSiteOrigin(url);
      if (!origin || !await hasSitePermission(origin)) return;
      const settings = await getSitePreferences(origin);
      if (!settings?.enabled || (await browser.tabs.get(tabId)).url !== url) return;
      await browser.scripting.executeScript({ target: { tabId }, files: ['/restore-reading.js'] });
    } catch (error) {
      console.warn('[LexiWeb] Automatic restoration failed:', error);
    }
  }
});
