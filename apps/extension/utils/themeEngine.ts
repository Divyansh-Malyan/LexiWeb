import type { ReadingTheme } from '../types/preferences';

export interface ThemeConfig {
  theme: ReadingTheme;
  background: string;
  text: string;
  link: string;
}

export function runThemeEngine(config: ThemeConfig | null) {
  type RGB = [number, number, number];

  type SavedProperty = {
    value: string;
    priority: string;
  };

  type ThemeState = {
    observer: MutationObserver | null;
    elements: Map<
      HTMLElement,
      Map<string, SavedProperty>
    >;
    frame: number | null;
  };

  const page = window as Window & {
    __lexiwebThemeState?: ThemeState;
  };

  // ==========================================
  // Restore previously modified styles
  // ==========================================

  const previous = page.__lexiwebThemeState;

  if (previous) {
    previous.observer?.disconnect();

    if (previous.frame !== null) {
      cancelAnimationFrame(previous.frame);
    }

    for (const [element, properties] of previous.elements) {
      for (const [property, original] of properties) {
        if (original.value) {
          element.style.setProperty(
            property,
            original.value,
            original.priority
          );
        } else {
          element.style.removeProperty(property);
        }
      }
    }

    delete page.__lexiwebThemeState;
  }

  // Restore-only operation.

  if (!config || config.theme === 'original') {
    return;
  }

  const state: ThemeState = {
    observer: null,
    elements: new Map(),
    frame: null,
  };

  page.__lexiwebThemeState = state;

  const isDark = config.theme === 'dark';

  // ==========================================
  // 1. Colour parsing
  // ==========================================

  function parseColor(
    value: string
  ): { rgb: RGB; alpha: number } | null {
    if (value === 'transparent') {
      return {
        rgb: [0, 0, 0],
        alpha: 0,
      };
    }

    // Handle hexadecimal colours.

    if (value.startsWith('#')) {
      let hex = value.slice(1);

      if (hex.length === 3) {
        hex = hex
          .split('')
          .map((character) => character.repeat(2))
          .join('');
      }

      if (!/^[0-9a-f]{6}$/i.test(hex)) {
        return null;
      }

      return {
        rgb: [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
        ],
        alpha: 1,
      };
    }

    // Handle RGB and RGBA colours.

    if (!/^rgba?\(/i.test(value)) {
      return null;
    }

    const matches = value.match(/[\d.]+/g);

    if (!matches || matches.length < 3) {
      return null;
    }

    const [red, green, blue, alpha = 1] =
      matches.map(Number);

    // Validate colour channels.

    if (
      red === undefined ||
      green === undefined ||
      blue === undefined
    ) {
      return null;
    }

    return {
      rgb: [red, green, blue],
      alpha,
    };
  }

  function toCSS(color: RGB): string {
    return `rgb(${color.map(Math.round).join(', ')})`;
  }

  // ==========================================
  // 2. Relative luminance
  // ==========================================

  function luminance(color: RGB): number {
    function linearize(channel: number): number {
      const normalized = channel / 255;

      return normalized <= 0.04045
        ? normalized / 12.92
        : Math.pow(
            (normalized + 0.055) / 1.055,
            2.4
          );
    }

    const [red, green, blue] = color;

    return (
      0.2126 * linearize(red) +
      0.7152 * linearize(green) +
      0.0722 * linearize(blue)
    );
  }

  // ==========================================
  // 3. Contrast ratio
  // ==========================================

  function contrastRatio(
    foreground: RGB,
    background: RGB
  ): number {
    const first = luminance(foreground);
    const second = luminance(background);

    const lighter = Math.max(first, second);
    const darker = Math.min(first, second);

    return (lighter + 0.05) / (darker + 0.05);
  }

  // ==========================================
  // 4. Colour blending
  // ==========================================

  function blend(
    first: RGB,
    second: RGB,
    amount: number
  ): RGB {
    function mix(a: number, b: number): number {
      return Math.round(
        a * (1 - amount) + b * amount
      );
    }

    return [
      mix(first[0], second[0]),
      mix(first[1], second[1]),
      mix(first[2], second[2]),
    ];
  }

  // ==========================================
  // Theme colour configuration
  // ==========================================

  const themeBackground: RGB =
    parseColor(config.background)?.rgb ??
    [255, 255, 255];

  const themeText: RGB =
    parseColor(config.text)?.rgb ??
    [34, 34, 34];

  const themeLink: RGB =
    parseColor(config.link)?.rgb ??
    [23, 78, 166];

  // ==========================================
  // 5. Background transformation
  // ==========================================

  function transformBackground(original: RGB): RGB {
    const brightness = luminance(original);

    const variation = isDark
      ? Math.min((1 - brightness) * 0.16, 0.16)
      : Math.min((1 - brightness) * 0.10, 0.10);

    const target: RGB = isDark
      ? [255, 255, 255]
      : [0, 0, 0];

    const transformed = blend(
      themeBackground,
      target,
      variation
    );

    // Preserve a small amount of the original hue.

    return blend(
      transformed,
      original,
      0.04
    );
  }

  // ==========================================
  // 6. Ensure readable foreground colours
  // ==========================================

  function ensureContrast(
    foreground: RGB,
    background: RGB
  ): RGB {
    // WCAG AA contrast target for ordinary text.

    if (contrastRatio(foreground, background) >= 4.5) {
      return foreground;
    }

    const black: RGB = [0, 0, 0];
    const white: RGB = [255, 255, 255];

    // Determine which colour provides better contrast.

    const target =
      contrastRatio(white, background) >
      contrastRatio(black, background)
        ? white
        : black;

    // Gradually blend toward the higher contrast colour.

    for (let step = 1; step <= 20; step++) {
      const amount = step / 20;

      const candidate = blend(
        foreground,
        target,
        amount
      );

      if (contrastRatio(candidate, background) >= 4.5) {
        return candidate;
      }
    }

    return target;
  }

  // ==========================================
  // 7. Save and modify inline styles
  // ==========================================

  function setStyle(
    element: HTMLElement,
    property: string,
    value: string
  ) {
    let properties = state.elements.get(element);

    if (!properties) {
      properties = new Map();
      state.elements.set(element, properties);
    }

    // Save the original property before modifying it.

    if (!properties.has(property)) {
      properties.set(property, {
        value: element.style.getPropertyValue(property),

        priority:
          element.style.getPropertyPriority(property),
      });
    }

    element.style.setProperty(
      property,
      value,
      'important'
    );
  }

  // ==========================================
  // 8. Exclude visual media
  // ==========================================

  function shouldSkip(element: HTMLElement): boolean {
    return Boolean(
      element.closest(
        [
          '[data-lexiweb-overlay]',
          'img',
          'picture',
          'video',
          'audio',
          'svg',
          'canvas',
          'iframe',
          'script',
          'style',
          'noscript',
        ].join(',')
      )
    );
  }

  // ==========================================
  // 9. Find effective background colour
  // ==========================================

  function getEffectiveBackground(
    element: HTMLElement
  ): RGB {
    const layers: {
      rgb: RGB;
      alpha: number;
    }[] = [];

    let current: HTMLElement | null = element;

    // Traverse parent elements to locate visible
    // background layers.

    while (current) {
      const style = getComputedStyle(current);

      const background = parseColor(
        style.backgroundColor
      );

      if (background && background.alpha > 0) {
        layers.push(background);

        // Stop when an opaque background is found.

        if (background.alpha >= 1) {
          break;
        }
      }

      current = current.parentElement;
    }

    // Combine transparent background layers.

    return layers.reverse().reduce<RGB>(
      (background, layer) =>
        blend(
          background,
          layer.rgb,
          layer.alpha
        ),
      themeBackground
    );
  }

  // ==========================================
  // 10. Inspect and transform elements
  // ==========================================

  function processElements(elements: Element[]) {
    const snapshots = elements
      .filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          !shouldSkip(element) &&
          !state.elements.has(element)
      )
      .map((element) => {
        const style = getComputedStyle(element);

        return {
          element,

          background:
            parseColor(style.backgroundColor),

          foreground:
            parseColor(style.color),

          backgroundImage:
            style.backgroundImage,

          border:
            style.borderTopStyle,
        };
      });

    // ========================================
    // First pass: transform background colours
    // ========================================

    for (const snapshot of snapshots) {
      const {
        element,
        background,
        backgroundImage,
      } = snapshot;

      // Preserve elements containing background images.

      if (backgroundImage !== 'none') {
        continue;
      }

      // Apply the selected theme to the main page.

      if (
        element === document.body ||
        element === document.documentElement
      ) {
        setStyle(
          element,
          'background-color',
          toCSS(themeBackground)
        );
      } else if (
        background &&
        background.alpha > 0
      ) {
        const transformed =
          transformBackground(background.rgb);

        setStyle(
          element,
          'background-color',
          `rgba(${transformed.join(', ')}, ${background.alpha})`
        );
      }
    }

    // ========================================
    // Second pass: ensure readable foregrounds
    // ========================================

    for (const snapshot of snapshots) {
      const {
        element,
        foreground,
        border,
        backgroundImage,
      } = snapshot;

      if (backgroundImage !== 'none') {
        continue;
      }

      const effectiveBackground =
        getEffectiveBackground(element);

      // Detect hyperlinks and their children.

      const isLink = Boolean(
        element.closest('a')
      );

      const preferredColor = isLink
        ? themeLink
        : themeText;

      // Preserve a small amount of the original
      // foreground colour.

      const desiredColor = foreground
        ? blend(
            preferredColor,
            foreground.rgb,
            0.08
          )
        : preferredColor;

      // Improve foreground and background contrast.

      const readableColor = ensureContrast(
        desiredColor,
        effectiveBackground
      );

      setStyle(
        element,
        'color',
        toCSS(readableColor)
      );

      // Transform visible borders.

      if (border !== 'none' && border !== 'hidden') {
        const borderColor = blend(
          effectiveBackground,
          readableColor,
          0.25
        );

        setStyle(
          element,
          'border-color',
          toCSS(borderColor)
        );
      }
    }
  }

  // ==========================================
  // 11. Apply the initial theme
  // ==========================================

  processElements([
    document.documentElement,

    ...document.querySelectorAll('body, body *'),
  ]);

  // Update browser-native controls and scrollbars.

  setStyle(
    document.documentElement,
    'color-scheme',
    isDark ? 'dark' : 'light'
  );

  // ==========================================
  // 12. Handle dynamically loaded content
  // ==========================================

  const pendingElements = new Set<Element>();

  state.observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof Element) {
          pendingElements.add(node);

          // Include all descendants of newly added elements.

          for (const child of node.querySelectorAll('*')) {
            pendingElements.add(child);
          }
        }
      }
    }

    // Batch processing into the next animation frame.

    if (
      pendingElements.size > 0 &&
      state.frame === null
    ) {
      state.frame = requestAnimationFrame(() => {
        state.frame = null;

        processElements(
          [...pendingElements].filter(
            (element) => element.isConnected
          )
        );

        pendingElements.clear();

        // Restore detached elements before releasing
        // their references.

        for (const [element, properties] of state.elements) {
          if (!element.isConnected) {
            for (const [property, original] of properties) {
              if (original.value) {
                element.style.setProperty(
                  property,
                  original.value,
                  original.priority
                );
              } else {
                element.style.removeProperty(property);
              }
            }

            state.elements.delete(element);
          }
        }
      });
    }
  });

  // Observe dynamically added webpage content.

  state.observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}
