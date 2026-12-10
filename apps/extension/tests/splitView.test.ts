import assert from 'node:assert/strict';
import test from 'node:test';

import { constrainSummaryPercent } from '../utils/splitView.ts';

test('split view keeps both panes above their minimum widths', () => {
  assert.equal(constrainSummaryPercent(1000, 1000, 600), 40);
  assert.equal(constrainSummaryPercent(1000, 1000, 950), 30);
  assert.equal(constrainSummaryPercent(1000, 1000, 50), 64);
});

test('split view adapts minimums for narrow viewports', () => {
  assert.equal(constrainSummaryPercent(500, 500, 490), 42);
  assert.equal(constrainSummaryPercent(0, 0, 0), 40);
});
