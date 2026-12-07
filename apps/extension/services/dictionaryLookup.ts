import { browser } from 'wxt/browser';
import { conservativeLemmas, dictionaryShardKey, normalizeLookupTerm } from './dictionaryCore';
import type {
  DictionaryLookupRequest,
  DictionaryLookupResponse,
  DictionaryLookupResult,
  DictionaryMeaning,
} from '../types/dictionary';

interface CompactMeaning { p: string; d: string; e?: string[]; s?: string[] }
interface DictionaryShard {
  entries: Record<string, CompactMeaning[]>;
  exceptions: Record<string, string[]>;
}

const MAX_CACHED_SHARDS = 24;
const shardCache = new Map<string, Promise<DictionaryShard>>();

async function loadShard(term: string): Promise<DictionaryShard> {
  const key = dictionaryShardKey(term);
  const existing = shardCache.get(key);
  if (existing) {
    shardCache.delete(key);
    shardCache.set(key, existing);
    return existing;
  }
  const path = `/dictionary/shards/${key}.json` as Parameters<typeof browser.runtime.getURL>[0];
  const request = fetch(browser.runtime.getURL(path))
    .then(async (response) => response.ok
      ? response.json() as Promise<DictionaryShard>
      : { entries: {}, exceptions: {} })
    .catch(() => ({ entries: {}, exceptions: {} }));
  shardCache.set(key, request);
  while (shardCache.size > MAX_CACHED_SHARDS) shardCache.delete(shardCache.keys().next().value as string);
  return request;
}

function expand(meanings: CompactMeaning[]): DictionaryMeaning[] {
  return meanings.slice(0, 12).map((meaning) => ({
    partOfSpeech: meaning.p,
    definition: meaning.d,
    examples: meaning.e ?? [],
    synonyms: meaning.s ?? [],
  }));
}

async function find(term: string): Promise<CompactMeaning[] | null> {
  return (await loadShard(term)).entries[term] ?? null;
}

export async function lookupDictionary(termValue: string): Promise<DictionaryLookupResult> {
  const started = performance.now();
  const query = normalizeLookupTerm(termValue) ?? '';
  if (!query) return { query, headword: null, meanings: [], matchedBy: 'none', latencyMs: performance.now() - started };
  const exact = await find(query);
  if (exact) return { query, headword: query, meanings: expand(exact), matchedBy: 'exact', latencyMs: performance.now() - started };

  const sourceShard = await loadShard(query);
  for (const base of sourceShard.exceptions[query] ?? []) {
    const meanings = await find(base);
    if (meanings) return { query, headword: base, meanings: expand(meanings), matchedBy: 'exception', latencyMs: performance.now() - started };
  }
  for (const lemma of conservativeLemmas(query)) {
    const meanings = await find(lemma);
    if (meanings) return { query, headword: lemma, meanings: expand(meanings), matchedBy: 'lemma', latencyMs: performance.now() - started };
  }
  return { query, headword: null, meanings: [], matchedBy: 'none', latencyMs: performance.now() - started };
}

export function registerDictionaryLookup(): void {
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'LEXIWEB_DICTIONARY_LOOKUP') return undefined;
    const request = message as DictionaryLookupRequest;
    void lookupDictionary(request.term)
      .then((result) => sendResponse({ requestId: request.requestId, result } satisfies DictionaryLookupResponse));
    return true;
  });
}
