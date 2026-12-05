import { browser } from 'wxt/browser';

import type { ReadingPreferences } from '../types/preferences';
import type {
  ReaderArticle,
  ReaderExtractionRequest,
  ReaderExtractionResponse,
  ReaderSession,
  ReaderTocPreferences,
} from '../types/reader';
import { DEFAULT_READER_TOC_PREFERENCES } from '../types/reader';

const READER_SESSION_PREFIX = 'lexiweb:reader:';
const READER_SESSION_TTL = 2 * 60 * 60 * 1000;
const MAX_READER_SESSIONS = 4;

export function getReaderSessionKey(id: string): string {
  return `${READER_SESSION_PREFIX}${id}`;
}

export function getReaderArticleId(urlValue: string): string | null {
  try {
    const url = new URL(urlValue);
    const readerUrl = new URL(browser.runtime.getURL('/reader.html'));
    if (url.origin !== readerUrl.origin || url.pathname !== readerUrl.pathname) {
      return null;
    }
    const id = url.searchParams.get('id');
    return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

function createId(): string {
  return crypto.randomUUID();
}

async function cleanupReaderSessions(): Promise<void> {
  const records = await browser.storage.session.get(null);
  const now = Date.now();
  const sessions = Object.entries(records)
    .filter(([key]) => key.startsWith(READER_SESSION_PREFIX))
    .map(([key, value]) => ({
      key,
      session: value as ReaderSession,
    }))
    .sort((first, second) =>
      second.session.article.extractedAt - first.session.article.extractedAt
    );

  const keysToRemove = sessions
    .filter(({ session }, index) =>
      session.expiresAt <= now || index >= MAX_READER_SESSIONS - 1
    )
    .map(({ key }) => key);

  if (keysToRemove.length > 0) {
    await browser.storage.session.remove(keysToRemove);
  }
}

export async function extractReaderArticle(
  tabId: number,
  sourceUrl: string
): Promise<ReaderArticle> {
  const url = new URL(sourceUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Reader Mode is unavailable on this browser page.');
  }

  const requestId = createId();

  await browser.scripting.executeScript({
    target: { tabId },
    files: ['/extract-reader.js'],
  });

  const request: ReaderExtractionRequest = {
    type: 'LEXIWEB_EXTRACT_READER_ARTICLE',
    requestId,
    sourceUrl,
  };

  const response: unknown = await browser.tabs.sendMessage(
    tabId,
    request
  );

  if (
    !response ||
    typeof response !== 'object' ||
    !('requestId' in response) ||
    typeof response.requestId !== 'string' ||
    !('ok' in response) ||
    typeof response.ok !== 'boolean'
  ) {
    throw new Error('Reader Mode did not receive an extraction response.');
  }

  const extractionResponse = response as ReaderExtractionResponse;

  if (extractionResponse.requestId !== requestId) {
    throw new Error('Reader Mode received an invalid extraction response.');
  }

  if (!extractionResponse.ok) {
    throw new Error(extractionResponse.error);
  }

  return extractionResponse.article;
}

export async function openReaderMode(
  tabId: number,
  sourceUrl: string,
  preferences: ReadingPreferences
): Promise<void> {
  const article = await extractReaderArticle(tabId, sourceUrl);

  const session: ReaderSession = {
    article,
    preferences: { ...preferences },
    tocPreferences: { ...DEFAULT_READER_TOC_PREFERENCES },
    preferencesUpdatedAt: Date.now(),
    expiresAt: Date.now() + READER_SESSION_TTL,
  };

  await cleanupReaderSessions();
  await browser.storage.session.set({
    [getReaderSessionKey(article.id)]: session,
  });

  await browser.tabs.create({
    url: browser.runtime.getURL(
      `/reader.html?id=${encodeURIComponent(article.id)}`
    ),
  });
}

export async function getReaderSession(
  id: string
): Promise<ReaderSession | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const key = getReaderSessionKey(id);
  const result = await browser.storage.session.get(key);
  const session = result[key] as ReaderSession | undefined;

  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    await browser.storage.session.remove(key);
    return null;
  }

  return {
    ...session,
    tocPreferences: {
      ...DEFAULT_READER_TOC_PREFERENCES,
      ...session.tocPreferences,
    },
  };
}

export async function removeReaderSession(id: string): Promise<void> {
  await browser.storage.session.remove(getReaderSessionKey(id));
}

export async function updateReaderPreferences(
  id: string,
  preferences: ReadingPreferences,
  updatedAt: number
): Promise<boolean> {
  const session = await getReaderSession(id);
  if (!session) return false;
  if ((session.preferencesUpdatedAt ?? 0) > updatedAt) return false;

  const updatedSession: ReaderSession = {
    ...session,
    preferences: { ...preferences },
    preferencesUpdatedAt: updatedAt,
  };
  await browser.storage.session.set({
    [getReaderSessionKey(id)]: updatedSession,
  });
  return true;
}

export async function updateReaderTocPreferences(
  id: string,
  tocPreferences: ReaderTocPreferences,
  updatedAt: number
): Promise<boolean> {
  const session = await getReaderSession(id);
  if (!session) return false;
  if ((session.preferencesUpdatedAt ?? 0) > updatedAt) return false;
  await browser.storage.session.set({
    [getReaderSessionKey(id)]: {
      ...session,
      tocPreferences: { ...tocPreferences },
      preferencesUpdatedAt: updatedAt,
    } satisfies ReaderSession,
  });
  return true;
}

export async function resetReaderPreferences(
  id: string,
  preferences: ReadingPreferences,
  tocPreferences: ReaderTocPreferences,
  updatedAt: number
): Promise<boolean> {
  const session = await getReaderSession(id);
  if (!session) return false;
  if ((session.preferencesUpdatedAt ?? 0) > updatedAt) return false;
  await browser.storage.session.set({
    [getReaderSessionKey(id)]: {
      ...session,
      preferences: { ...preferences },
      tocPreferences: { ...tocPreferences },
      preferencesUpdatedAt: updatedAt,
    } satisfies ReaderSession,
  });
  return true;
}
