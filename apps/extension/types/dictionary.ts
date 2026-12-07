export interface DictionaryMeaning {
  partOfSpeech: string;
  definition: string;
  examples: string[];
  synonyms: string[];
}

export interface DictionaryLookupResult {
  query: string;
  headword: string | null;
  meanings: DictionaryMeaning[];
  matchedBy: 'exact' | 'exception' | 'lemma' | 'none';
  latencyMs: number;
}

export interface DictionaryLookupRequest {
  type: 'LEXIWEB_DICTIONARY_LOOKUP';
  requestId: string;
  term: string;
}

export interface DictionaryLookupResponse {
  requestId: string;
  result: DictionaryLookupResult;
}
