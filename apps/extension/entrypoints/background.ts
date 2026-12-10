import { browser } from 'wxt/browser';

import '../services/ttsModelCoordinator';
import { getSitePreferences } from '../services/siteStorage';
import { getSiteOrigin, hasSitePermission } from '../services/sitePermissions';
import { registerDictionaryLookup } from '../services/dictionaryLookup';
import { registerAIProxy } from '../services/aiProxy';
import { openCapturedSelectionNarration } from '../services/ttsSession';

export default defineBackground(() => {
  registerDictionaryLookup();
  registerAIProxy();
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)
      || message.type !== 'LEXIWEB_NARRATE_CAPTURED_SELECTION') return undefined;
    const value = message as { text?: unknown };
    if (typeof value.text !== 'string' || !value.text.trim() || value.text.length > 8_000) {
      sendResponse({ ok: false, message: 'The selected text is invalid or too long.' });
      return false;
    }
    void openCapturedSelectionNarration(value.text, sender.tab?.url ?? '')
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : 'Narration could not be opened.' }));
    return true;
  });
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
