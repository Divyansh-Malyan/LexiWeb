import type { SpeechChunk } from '../types/tts';

interface NarrationRequestBase {
  readonly id: string;
  readonly queue: readonly SpeechChunk[];
  readonly startIndex: number;
  readonly sourceTextLength: number;
}

export interface ArticleNarrationRequest extends NarrationRequestBase {
  readonly mode: 'article';
  readonly source: HTMLElement;
}

export interface SelectionNarrationRequest extends NarrationRequestBase {
  readonly mode: 'selection';
  readonly source: {
    readonly text: string;
    readonly range: Range;
    readonly startContainer: Node;
    readonly startOffset: number;
    readonly endContainer: Node;
    readonly endOffset: number;
    readonly document: Document;
  };
}

export type NarrationRequest = ArticleNarrationRequest | SelectionNarrationRequest;

export function createNarrationRequest(request: NarrationRequest): NarrationRequest {
  return Object.freeze({ ...request, queue: Object.freeze([...request.queue]) });
}

export async function prepareNarrationRequest<T>(
  request: NarrationRequest,
  prepareModel: () => Promise<T>
): Promise<{ request: NarrationRequest; model: T }> {
  const model = await prepareModel();
  return { request, model };
}
