import type { ReadingPreferences } from '../types/preferences';

export const DEFAULT_PREFERENCES: ReadingPreferences = {
  fontFamily: 'original',
  fontSize: 18,
  lineHeight: 1.8,
  letterSpacing: 0.5,
  wordSpacing: 1,
  textAlignment: 'original',
  theme: 'original',
  rulerEnabled: false,
  rulerHeight: 36,
  rulerOpacity: 30,
  rulerColor: 'yellow',
  focusEnabled: false,
  focusHeight: 120,
  focusOpacity: 70,
  focusColor: 'black',
  focusTracking: 'mouse',
  instantLookupEnabled: true,
  readingWidthEnabled: false,
  readingWidth: 65,
  centerReadingContent: true,
};
