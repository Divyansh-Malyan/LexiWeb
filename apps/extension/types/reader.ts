import type { FontFamily, ReadingPreferences } from './preferences';

export interface ReaderTocPreferences {
  tocVisible: boolean;
  tocMatchArticleTypography: boolean;
  tocFontFamily: FontFamily;
  tocFontSize: number;
  tocLineHeight: number;
  tocWidth: number;
  tocLetterSpacing: number;
  tocWordSpacing: number;
}

export const DEFAULT_READER_TOC_PREFERENCES: ReaderTocPreferences = {
  tocVisible: true,
  tocMatchArticleTypography: false,
  tocFontFamily: 'system-ui',
  tocFontSize: 16,
  tocLineHeight: 1.6,
  tocWidth: 260,
  tocLetterSpacing: 0,
  tocWordSpacing: 0,
};

export interface ReaderArticle {
  id: string;
  sourceUrl: string;
  title: string;
  content: string;
  textContent: string;
  excerpt: string | null;
  byline: string | null;
  siteName: string | null;
  publishedTime: string | null;
  language: string | null;
  wordCount: number;
  estimatedReadingMinutes: number;
  extractedAt: number;
}

export interface ReaderSession {
  article: ReaderArticle;
  preferences: ReadingPreferences;
  tocPreferences: ReaderTocPreferences;
  preferencesUpdatedAt: number;
  expiresAt: number;
}

export interface ReaderExtractionRequest {
  type: 'LEXIWEB_EXTRACT_READER_ARTICLE';
  requestId: string;
  sourceUrl: string;
}

export type ReaderExtractionResponse =
  | {
      requestId: string;
      ok: true;
      article: ReaderArticle;
    }
  | {
      requestId: string;
      ok: false;
      error: string;
    };
