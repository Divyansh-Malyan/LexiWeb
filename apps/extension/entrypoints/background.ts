import { browser } from 'wxt/browser';

import { getSitePreferences } from '../services/siteStorage';

import {
  getSiteOrigin,
  hasSitePermission,
} from '../services/sitePermissions';

export default defineBackground(() => {
  browser.tabs.onUpdated.addListener(
    (tabId, changeInfo, tab) => {
      if (changeInfo.status !== 'complete') {
        return;
      }

      if (!tab.url) {
        return;
      }

      void restoreReadingAssistance(tabId, tab.url);
    }
  );

  async function restoreReadingAssistance(
    tabId: number,
    url: string
  ): Promise<void> {
    try {
      const origin = getSiteOrigin(url);

      if (!origin) return;

      const permitted =
        await hasSitePermission(origin);

      if (!permitted) return;

      const settings =
        await getSitePreferences(origin);

      if (!settings?.enabled) return;

      const currentTab = await browser.tabs.get(tabId);

      if (currentTab.url !== url) return;

      await browser.scripting.executeScript({
        target: { tabId },
        files: ['/restore-reading.js'],
      });
    } catch (error) {
      console.warn(
        '[LexiWeb] Automatic restoration failed:',
        error
      );
    }
  }
});