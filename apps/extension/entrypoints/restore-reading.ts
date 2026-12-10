import { getSitePreferences } from '../services/siteStorage';
import { generateReadingCSS } from '../utils/cssGenerator';
import { runThemeEngine } from '../utils/themeEngine';
import { THEME_COLORS } from '../constants/themes';
import { DEFAULT_PREFERENCES } from '../constants/defaults';
import { runReadingRuler } from '../utils/readingRuler';
import { runFocusMode } from '../utils/focusMode';
import { runInstantLookup } from '../utils/instantLookup';
import { installFloatingCardController, installFloatingCardGeometry } from '../utils/floatingCard';
import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';

export default defineUnlistedScript(async () => {
  const origin = window.location.origin;

  const settings = await getSitePreferences(origin);

  if (!settings?.enabled) {
    return;
  }

  const preferences = {
    ...DEFAULT_PREFERENCES,
    ...settings.preferences,
  };

  const css = generateReadingCSS(preferences);

  let style = document.getElementById(
    'lexiweb-reading-style'
  );

  const previous = style?.dataset.preferences;

  if (previous === JSON.stringify(preferences)) {
    return;
  }

  if (!style) {
    style = document.createElement('style');
    style.id = 'lexiweb-reading-style';

    document.head.appendChild(style);
  }

  style.textContent = css;

  runReadingRuler(
    preferences.rulerEnabled
      ? {
          height: preferences.rulerHeight,
          opacity: preferences.rulerOpacity,
          color: preferences.rulerColor,
        }
      : null
  );

  runFocusMode(
    preferences.focusEnabled
      ? {
          height: preferences.focusHeight,
          opacity: preferences.focusOpacity,
          color: preferences.focusColor,
          tracking: preferences.focusTracking,
        }
      : null
  );

  installFloatingCardGeometry();
  installFloatingCardController();
  runInstantLookup({ enabled: true, dictionaryEnabled: preferences.instantLookupEnabled });

  if (preferences.theme === 'original') {
    runThemeEngine(null);
  } else {
    runThemeEngine({
      theme: preferences.theme,
      ...THEME_COLORS[preferences.theme],
    });
  }

  style.dataset.preferences =
    JSON.stringify(preferences);
});
