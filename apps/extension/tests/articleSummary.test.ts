import assert from 'node:assert/strict';
import test from 'node:test';

import { serializeArticleBlocks } from '../utils/articleSummary.ts';

test('article serialization preserves headings, paragraphs, and list structure', () => {
  assert.equal(serializeArticleBlocks([
    { tagName: 'H1', text: '  Research   report ' },
    { tagName: 'P', text: 'A result with 42 participants.' },
    { tagName: 'LI', text: 'First finding' },
  ]), '# Research report\n\nA result with 42 participants.\n\n- First finding');
});

test('article serialization ignores empty blocks', () => {
  assert.equal(serializeArticleBlocks([{ tagName: 'P', text: '  ' }, { tagName: 'H2', text: 'Methods' }]), '## Methods');
});
