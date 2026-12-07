import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { conservativeLemmas, dictionaryShardKey, normalizeLookupTerm } from '../services/dictionaryCore.ts';

test('normalizes punctuation, case, whitespace, apostrophes and compounds', () => {
  assert.equal(normalizeLookupTerm(' “Running,” '), 'running');
  assert.equal(normalizeLookupTerm('Mother–in–law'), null);
  assert.equal(normalizeLookupTerm("Mother-in-law"), 'mother-in-law');
  assert.equal(normalizeLookupTerm('two words'), 'two words');
  assert.equal(normalizeLookupTerm('not / a word'), null);
});

test('creates deterministic two-character shard keys', () => {
  assert.equal(dictionaryShardKey('Algorithm'), 'al');
  assert.equal(dictionaryShardKey('I'), 'i_');
});

test('generates conservative regular lemmas', () => {
  assert.ok(conservativeLemmas('running').includes('run'));
  assert.ok(conservativeLemmas('algorithms').includes('algorithm'));
  assert.ok(conservativeLemmas('developed').includes('develop'));
  assert.deepEqual(conservativeLemmas('children'), []);
  assert.deepEqual(conservativeLemmas('went'), []);
});

type TestShard = { entries: Record<string, unknown[]>; exceptions: Record<string, string[]> };
const loadShard = async (word: string): Promise<TestShard> => JSON.parse(await readFile(
  new URL(`../public/dictionary/shards/${dictionaryShardKey(word)}.json`, import.meta.url),
  'utf8'
)) as TestShard;

async function resolvesTo(word: string, expected: string): Promise<void> {
  const normalized = normalizeLookupTerm(word);
  assert.ok(normalized);
  const source = await loadShard(normalized);
  if (source.entries[normalized]) return assert.equal(normalized, expected);
  for (const base of [...(source.exceptions[normalized] ?? []), ...conservativeLemmas(normalized)]) {
    if ((await loadShard(base)).entries[base]) return assert.equal(base, expected);
  }
  assert.fail(`${word} did not resolve`);
}

test('processed dictionary contains common, uncommon, compound and polysemous entries', async () => {
  assert.ok((await loadShard('algorithm')).entries.algorithm);
  assert.ok((await loadShard('syzygy')).entries.syzygy);
  assert.ok((await loadShard('mother-in-law')).entries['mother-in-law']);
  assert.ok(((await loadShard('bank')).entries.bank?.length ?? 0) > 3);
  assert.equal((await loadShard('lexiwebnonword')).entries.lexiwebnonword, undefined);
});

test('processed exceptions and conservative rules resolve inflections', async () => {
  await resolvesTo('children', 'child');
  await resolvesTo('went', 'go');
  assert.ok(((await loadShard('better')).exceptions.better ?? []).includes('good'));
  await resolvesTo('algorithms', 'algorithm');
  assert.ok(conservativeLemmas('developed').includes('develop'));
});
