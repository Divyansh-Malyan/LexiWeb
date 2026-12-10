import { browser } from 'wxt/browser';

const TTS_SESSION_PREFIX = 'lexiweb:tts-selection:';

interface SelectionNarrationSession {
  text: string;
  sourceUrl: string;
  expiresAt: number;
}

export async function openSelectionNarration(
  tabId: number,
  sourceUrl: string
): Promise<void> {
  const results = await browser.scripting.executeScript({
    target: { tabId },
    func: () => window.getSelection()?.toString() ?? '',
  });
  const text = (results[0]?.result ?? '').trim();
  if (text.length < 2) throw new Error('Select some webpage text first.');
  const id = crypto.randomUUID();
  const session: SelectionNarrationSession = {
    text,
    sourceUrl,
    expiresAt: Date.now() + 60 * 60 * 1000,
  };
  await browser.storage.session.set({ [`${TTS_SESSION_PREFIX}${id}`]: session });
  await browser.tabs.create({
    url: browser.runtime.getURL(`/narration.html?id=${encodeURIComponent(id)}`),
  });
}

export async function openCapturedSelectionNarration(
  text: string,
  sourceUrl: string
): Promise<void> {
  if (text.trim().length < 2) throw new Error('Select some webpage text first.');
  const id = crypto.randomUUID();
  const session: SelectionNarrationSession = {
    text,
    sourceUrl,
    expiresAt: Date.now() + 60 * 60 * 1000,
  };
  await browser.storage.session.set({ [`${TTS_SESSION_PREFIX}${id}`]: session });
  await browser.tabs.create({
    url: browser.runtime.getURL(`/narration.html?id=${encodeURIComponent(id)}`),
  });
}

export async function getSelectionNarration(
  id: string
): Promise<SelectionNarrationSession | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const key = `${TTS_SESSION_PREFIX}${id}`;
  const result = await browser.storage.session.get(key);
  const session = result[key] as SelectionNarrationSession | undefined;
  if (!session || session.expiresAt <= Date.now()) {
    await browser.storage.session.remove(key);
    return null;
  }
  return session;
}
