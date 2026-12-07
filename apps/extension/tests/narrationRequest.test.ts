import assert from 'node:assert/strict';
import test from 'node:test';

import { createNarrationRequest, prepareNarrationRequest } from '../services/narrationRequest.ts';
import type { SpeechChunk } from '../types/tts.ts';

test('model preparation preserves the original selection narration request', async () => {
  const chunk = {
    id: 'selection:1:0:0',
    text: 'only the selected words',
    element: null,
    passageId: 'selection:1:0',
    mode: 'selection',
    boundary: 'paragraph',
  } satisfies SpeechChunk;
  const fakeRange = { cloneRange: () => fakeRange } as unknown as Range;
  const request = createNarrationRequest({
    id: 'selection-request-1',
    mode: 'selection',
    source: {
      text: chunk.text,
      range: fakeRange,
      startContainer: {} as Node,
      startOffset: 3,
      endContainer: {} as Node,
      endOffset: 26,
      document: {} as Document,
    },
    sourceTextLength: chunk.text.length,
    queue: [chunk],
    startIndex: 0,
  });

  let finishPreparation!: (value: string) => void;
  const preparation = new Promise<string>((resolve) => { finishPreparation = resolve; });
  const resultPromise = prepareNarrationRequest(request, () => preparation);
  finishPreparation('READY');
  const result = await resultPromise;

  assert.strictEqual(result.request, request);
  assert.equal(result.request.mode, 'selection');
  assert.deepEqual(result.request.queue.map((item) => item.text), [chunk.text]);
  assert.equal(result.model, 'READY');
  assert(Object.isFrozen(result.request));
  assert(Object.isFrozen(result.request.queue));
});
