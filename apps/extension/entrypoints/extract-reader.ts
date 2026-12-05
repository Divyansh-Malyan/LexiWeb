import { Readability } from '@mozilla/readability';
import DOMPurify from 'dompurify';
import { browser } from 'wxt/browser';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';

import type {
  ReaderArticle,
  ReaderExtractionRequest,
  ReaderExtractionResponse,
} from '../types/reader';

const READING_SPEED = 200;
const MAX_CONTENT_LENGTH = 1_500_000;
const MAX_TEXT_LENGTH = 750_000;

function cleanMetadata(value: string | null | undefined): string | null {
  const cleaned = value?.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned : null;
}

function cleanTitle(
  value: string | null | undefined,
  siteName: string | null,
  sourceUrl: string
): string {
  const title = cleanMetadata(value) ?? 'Untitled article';
  const suffixes = [siteName];
  if (new URL(sourceUrl).hostname.endsWith('wikipedia.org')) {
    suffixes.push('Wikipedia');
  }

  for (const suffix of suffixes) {
    if (!suffix) continue;
    const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cleaned = title.replace(
      new RegExp(`\\s+(?:[-|–—])\\s+${escaped}$`, 'i'),
      ''
    ).trim();
    if (cleaned && cleaned !== title) return cleaned;
  }
  return title;
}

function cleanByline(value: string | null | undefined): string | null {
  const byline = cleanMetadata(value);
  if (
    !byline ||
    byline.length > 120 ||
    /^\d+(?:\.\d+){2,}\s+/.test(byline) ||
    /\b(?:contents|references|external links)\b/i.test(byline)
  ) return null;
  return byline;
}

function cleanExcerpt(
  value: string | null | undefined,
  textContent: string
): string | null {
  const excerpt = cleanMetadata(value);
  if (!excerpt || excerpt.length > 220) return null;
  if (
    excerpt.length > 140 &&
    textContent.toLocaleLowerCase().startsWith(excerpt.toLocaleLowerCase())
  ) return null;
  return excerpt;
}

function getPublishedTime(documentClone: Document): string | null {
  const selectors = [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[name="date"]',
    'meta[name="pubdate"]',
    'time[datetime]',
  ];

  for (const selector of selectors) {
    const element = documentClone.querySelector(selector);
    const value = element instanceof HTMLMetaElement
      ? element.content
      : element?.getAttribute('datetime');
    if (cleanMetadata(value)) return cleanMetadata(value);
  }
  return null;
}

function countWords(text: string): number {
  const normalized = text.trim();
  if (!normalized) return 0;

  const cjkCharacters = normalized.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
  const nonCjkText = normalized.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ');
  const spacedWords = nonCjkText.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return cjkCharacters + spacedWords;
}

function safeUrl(value: string, baseUrl: string): string | null {
  try {
    const url = new URL(value, baseUrl);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function prepareArticleHtml(content: string, sourceUrl: string): string {
  const sanitized = DOMPurify.sanitize(content, {
    ALLOWED_TAGS: [
      'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code',
      'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption',
      'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img',
      'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'section',
      'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody',
      'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul', 'var',
    ],
    ALLOWED_ATTR: [
      'alt', 'colspan', 'datetime', 'height', 'href', 'lang', 'rowspan',
      'scope', 'src', 'srcset', 'title', 'width',
    ],
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['form', 'input', 'button', 'iframe', 'object', 'embed', 'svg', 'math'],
    FORBID_ATTR: ['style'],
  });

  const template = document.createElement('template');
  template.innerHTML = sanitized;

  for (const link of template.content.querySelectorAll('a')) {
    const href = link.getAttribute('href');
    const resolved = href ? safeUrl(href, sourceUrl) : null;
    if (resolved) {
      link.setAttribute('href', resolved);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    } else {
      link.removeAttribute('href');
    }
  }

  for (const image of template.content.querySelectorAll('img')) {
    const source = image.getAttribute('src');
    const resolved = source ? safeUrl(source, sourceUrl) : null;
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    if (resolved?.startsWith('http')) {
      image.setAttribute('data-reader-src', resolved);
      image.setAttribute('loading', 'lazy');
      image.setAttribute('decoding', 'async');
      image.setAttribute('referrerpolicy', 'no-referrer');
    } else {
      image.remove();
    }
  }

  return template.innerHTML;
}

function extractArticle(request: ReaderExtractionRequest): ReaderArticle {
  const requestedUrl = new URL(request.sourceUrl);
  const currentUrl = new URL(window.location.href);
  if (
    requestedUrl.origin !== currentUrl.origin ||
    requestedUrl.pathname !== currentUrl.pathname ||
    requestedUrl.search !== currentUrl.search
  ) {
    throw new Error('The source page changed before Reader Mode could extract it. Please try again.');
  }

  const clone = document.cloneNode(true) as Document;
  clone.querySelectorAll(
    '[data-lexiweb-overlay], #lexiweb-reading-style, script, noscript'
  ).forEach((element) => element.remove());

  const publishedTime = getPublishedTime(clone);
  const parsed = new Readability(clone, {
    charThreshold: 300,
  }).parse();

  if (!parsed?.content || !parsed.textContent?.trim()) {
    throw new Error('No meaningful article content was found on this page.');
  }

  const content = prepareArticleHtml(parsed.content, request.sourceUrl);
  const textContent = parsed.textContent.replace(/\s+/g, ' ').trim();
  if (!content.trim() || !textContent) {
    throw new Error('The extracted article was empty after safety checks.');
  }
  if (
    content.length > MAX_CONTENT_LENGTH ||
    textContent.length > MAX_TEXT_LENGTH
  ) {
    throw new Error('This article is too large to open safely in Reader Mode.');
  }

  const wordCount = countWords(textContent);
  const siteName = cleanMetadata(parsed.siteName);
  return {
    id: crypto.randomUUID(),
    sourceUrl: request.sourceUrl,
    title: cleanTitle(parsed.title, siteName, request.sourceUrl),
    content,
    textContent,
    excerpt: cleanExcerpt(parsed.excerpt, textContent),
    byline: cleanByline(parsed.byline),
    siteName,
    publishedTime,
    language: cleanMetadata(parsed.lang ?? document.documentElement.lang),
    wordCount,
    estimatedReadingMinutes: Math.max(1, Math.ceil(wordCount / READING_SPEED)),
    extractedAt: Date.now(),
  };
}

export default defineUnlistedScript(() => {
  const page = window as Window & {
    __lexiwebReaderExtractorReady?: boolean;
  };
  if (page.__lexiwebReaderExtractorReady) return;
  page.__lexiwebReaderExtractorReady = true;

  browser.runtime.onMessage.addListener((message: unknown) => {
    if (
      !message ||
      typeof message !== 'object' ||
      !('type' in message) ||
      message.type !== 'LEXIWEB_EXTRACT_READER_ARTICLE' ||
      !('requestId' in message) ||
      typeof message.requestId !== 'string' ||
      !('sourceUrl' in message) ||
      typeof message.sourceUrl !== 'string'
    ) return undefined;

    const request: ReaderExtractionRequest = {
      type: message.type,
      requestId: message.requestId,
      sourceUrl: message.sourceUrl,
    };

    try {
      const response: ReaderExtractionResponse = {
        requestId: request.requestId,
        ok: true,
        article: extractArticle(request),
      };
      return Promise.resolve(response);
    } catch (error) {
      const response: ReaderExtractionResponse = {
        requestId: request.requestId,
        ok: false,
        error: error instanceof Error
          ? error.message
          : 'Reader Mode could not extract this article.',
      };
      return Promise.resolve(response);
    }
  });
});
