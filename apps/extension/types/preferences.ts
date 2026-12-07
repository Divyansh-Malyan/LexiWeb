export type FontFamily =
  | 'original'
  | 'Arial'
  | 'Verdana'
  | 'Tahoma'
  | 'Georgia'
  | 'system-ui'
  | 'OpenDyslexic'
  | 'Lexend';

export type ReadingTheme =
  | 'original'
  | 'light'
  | 'dark'
  | 'cream'
  | 'blue'
  | 'green';

export type TextAlignment =
  | 'original'
  | 'left'
  | 'center'
  | 'right';

export type RulerColor =
  | 'yellow'
  | 'green'
  | 'blue'
  | 'pink'
  | 'purple';

export type FocusColor = 'black' | 'white';

export type FocusTracking =
  | 'mouse'
  | 'fixed'
  | 'keyboard';

export interface ReadingPreferences {
  fontFamily: FontFamily;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  wordSpacing: number;
  textAlignment: TextAlignment;
  theme: ReadingTheme;
  rulerEnabled: boolean;
  rulerHeight: number;
  rulerOpacity: number;
  rulerColor: RulerColor;
  focusEnabled: boolean;
  focusHeight: number;
  focusOpacity: number;
  focusColor: FocusColor;
  focusTracking: FocusTracking;
  instantLookupEnabled: boolean;
  readingWidthEnabled: boolean;
  readingWidth: number;
  centerReadingContent: boolean;
}
