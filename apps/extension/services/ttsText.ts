import type { NarrationPreferences, SpeechChunk } from '../types/tts';

const STARTUP_MAX_CHARACTERS = 190;
const CONTINUOUS_MAX_CHARACTERS = 480;
const MAX_SENTENCES_PER_CHUNK = 5;
const SPEAKABLE_SELECTOR = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'li', 'blockquote', 'figcaption', 'caption', 'dd', 'dt',
].join(',');
const CITATION_SELECTOR = [
  'sup.reference', '.mw-editsection', '.reference-backlink',
  '[role="doc-noteref"]', '[aria-label^="Reference"]',
].join(',');

const ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\be\.\s?g\.(?=\s|$)/gi, 'for example'],
  [/\bi\.\s?e\.(?=\s|$)/gi, 'that is'],
  [/\betc\.(?=\s|$)/gi, 'et cetera.'],
  [/\bapprox\.(?=\s|$)/gi, 'approximately'],
  [/\bvs\.(?=\s|$)/gi, 'versus'],
  [/\bDr\.(?=\s+[A-Z])/g, 'Doctor'],
  [/\bMr\.(?=\s+[A-Z])/g, 'Mister'],
  [/\bMrs\.(?=\s+[A-Z])/g, 'Missus'],
  [/\bProf\.(?=\s+[A-Z])/g, 'Professor'],
];
const SPELLED_INITIALISMS = /\b(AI|ML|NLP|API|HTML|CSS|SQL|HTTP|HTTPS|URL|GPU|CPU|RAM|USB|PDF)\b/g;

export interface NarrationTextOptions {
  smartAbbreviations?: boolean;
  skipCitations?: boolean;
}

export function normalizeNarrationText(value: string, options: NarrationTextOptions = {}): string {
  let normalized = value.normalize('NFKC');
  if (options.skipCitations !== false) {
    normalized = normalized.replace(/\[(?:\d+|[a-z])(?:\s*[,–-]\s*\d+)*\]/gi, '');
  }
  if (options.smartAbbreviations !== false) {
    for (const [pattern, replacement] of ABBREVIATIONS) normalized = normalized.replace(pattern, replacement);
    normalized = normalized.replace(SPELLED_INITIALISMS, (value) => [...value].join(' '));
  }
  return normalized
    .replace(/(\d+(?:\.\d+)?)\s*%(?=\s|[.,;:!?)]|$)/g, '$1 percent')
    .replace(/₹\s*(\d+(?:\.\d+)?)/g, '$1 rupees')
    .replace(/\$\s*(\d+(?:\.\d+)?)/g, '$1 dollars')
    .replace(/(\d+(?:\.\d+)?)\s*°\s*C\b/gi, '$1 degrees Celsius')
    .replace(/\s+/g, ' ')
    .trim();
}

export function segmentNarrationSentences(text: string): string[] {
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    return Array.from(segmenter.segment(text), ({ segment }) => segment.trim()).filter(Boolean);
  }
  return text.match(/[^.!?]+(?:[.!?]+["'’”)]*|$)/g)?.map((value) => value.trim()).filter(Boolean) ?? [text];
}

function splitLongSentence(sentence: string, maximum: number): string[] {
  if (sentence.length <= maximum) return [sentence];
  const clauses = sentence.split(/(?<=[,;:])\s+/);
  const parts: string[] = [];
  let current = '';
  for (const clause of clauses) {
    if (current && current.length + clause.length + 1 > maximum) {
      parts.push(current);
      current = clause;
    } else {
      current = current ? `${current} ${clause}` : clause;
    }
  }
  if (current) parts.push(current);
  return parts.flatMap((part) => part.length <= maximum
    ? [part]
    : part.match(new RegExp(`.{1,${maximum}}(?:\\s|$)`, 'g'))?.map((value) => value.trim()) ?? [part]);
}

function splitParagraph(text: string, startup: boolean): string[] {
  const maximum = startup ? STARTUP_MAX_CHARACTERS : CONTINUOUS_MAX_CHARACTERS;
  const maximumSentences = startup ? 2 : MAX_SENTENCES_PER_CHUNK;
  const sentences = segmentNarrationSentences(text).flatMap((sentence) => splitLongSentence(sentence, maximum));
  const chunks: string[] = [];
  let current: string[] = [];
  for (const sentence of sentences) {
    const length = current.join(' ').length + (current.length ? 1 : 0) + sentence.length;
    if (current.length && (length > maximum || current.length >= maximumSentences)) {
      chunks.push(current.join(' '));
      current = [sentence];
    } else current.push(sentence);
  }
  if (current.length) chunks.push(current.join(' '));
  return chunks;
}

function getElementText(element: HTMLElement, skipCitations: boolean): string {
  if (!skipCitations) return element.innerText;
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(CITATION_SELECTOR).forEach((value) => value.remove());
  return clone.innerText || clone.textContent || '';
}

export function collectArticleSpeechChunks(
  article: HTMLElement,
  preferences?: Pick<NarrationPreferences, 'smartAbbreviations' | 'skipCitations'>
): SpeechChunk[] {
  const options = {
    smartAbbreviations: preferences?.smartAbbreviations ?? true,
    skipCitations: preferences?.skipCitations ?? true,
  };
  const elements = Array.from(article.querySelectorAll<HTMLElement>(SPEAKABLE_SELECTOR))
    .filter((element) => !element.closest('pre, code, [aria-hidden="true"], nav'))
    .filter((element) => !element.querySelector(SPEAKABLE_SELECTOR));
  const chunks: SpeechChunk[] = [];
  for (const [elementIndex, element] of elements.entries()) {
    const text = normalizeNarrationText(getElementText(element, options.skipCitations), options);
    if (!text) continue;
    element.dataset.narrationPassage = String(elementIndex);
    const heading = /^H[1-6]$/.test(element.tagName);
    const list = element.tagName === 'LI';
    const parts = splitParagraph(text, chunks.length === 0);
    for (const [partIndex, part] of parts.entries()) {
      chunks.push({
        id: `${elementIndex}:${partIndex}`,
        text: part,
        element,
        passageId: String(elementIndex),
        mode: 'article',
        boundary: partIndex < parts.length - 1 ? 'sentence' : heading ? 'heading' : list ? 'list' : 'paragraph',
      });
    }
  }
  return chunks;
}

export function createSelectionSpeechChunks(
  selectedText: string,
  sourceRange: Range,
  preferences?: Pick<NarrationPreferences, 'smartAbbreviations' | 'skipCitations'>
): SpeechChunk[] {
  const selectionId = `selection:${Date.now()}`;
  const paragraphs = selectedText.split(/\n+/).map((value) => value.trim()).filter(Boolean);
  const chunks: SpeechChunk[] = [];
  for (const [paragraphIndex, paragraph] of paragraphs.entries()) {
    const normalized = normalizeNarrationText(paragraph, preferences);
    if (!normalized) continue;
    const parts = splitParagraph(normalized, chunks.length === 0);
    for (const [partIndex, part] of parts.entries()) {
      chunks.push({
        id: `${selectionId}:${paragraphIndex}:${partIndex}`,
        text: part,
        element: null,
        passageId: `${selectionId}:${paragraphIndex}`,
        mode: 'selection',
        sourceRange: sourceRange.cloneRange(),
        boundary: partIndex < parts.length - 1 ? 'sentence' : 'paragraph',
      });
    }
  }
  return chunks;
}
