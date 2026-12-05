import { browser } from 'wxt/browser';

import type {
  ReadingPreferences,
} from '../types/preferences';

// ==========================================
// 1. Local font declarations
// ==========================================

function generateFontFaces(
  fontFamily: ReadingPreferences['fontFamily']
): string {
  if (fontFamily === 'OpenDyslexic') {
    return `
      @font-face {
        font-family: 'OpenDyslexic';

        src: url('${browser.runtime.getURL(
          '/fonts/opendyslexic-latin-400-normal.woff2'
        )}') format('woff2');

        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }

      @font-face {
        font-family: 'OpenDyslexic';

        src: url('${browser.runtime.getURL(
          '/fonts/opendyslexic-latin-700-normal.woff2'
        )}') format('woff2');

        font-weight: 700;
        font-style: normal;
        font-display: swap;
      }
    `;
  }

  if (fontFamily === 'Lexend') {
    return `
      @font-face {
        font-family: 'Lexend';

        src: url('${browser.runtime.getURL(
          '/fonts/lexend-latin-400-normal.woff2'
        )}') format('woff2');

        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }

      @font-face {
        font-family: 'Lexend';

        src: url('${browser.runtime.getURL(
          '/fonts/lexend-latin-700-normal.woff2'
        )}') format('woff2');

        font-weight: 700;
        font-style: normal;
        font-display: swap;
      }
    `;
  }

  return '';
}

// ==========================================
// 2. Generate reading styles
// ==========================================

export function generateReadingCSS(
  preferences: ReadingPreferences
): string {
  const {
    fontFamily,
    fontSize,
    lineHeight,
    letterSpacing,
    wordSpacing,
    textAlignment,
    readingWidthEnabled,
    readingWidth,
    centerReadingContent,
  } = preferences;

  // Register custom fonts when required.

  const fontFaces = generateFontFaces(fontFamily);

  // Preserve the website font when original
  // is selected.

  const fontDeclaration =
    fontFamily !== 'original'
      ? `font-family: ${fontFamily === 'system-ui'
          ? 'system-ui'
          : `"${fontFamily}"`
        }, sans-serif !important;`
      : '';

  // ========================================
  // Typography declarations
  // ========================================

  const textStyles = [
    fontDeclaration,

    `font-size: ${fontSize}px !important;`,

    `line-height: ${lineHeight} !important;`,

    `letter-spacing: ${letterSpacing}px !important;`,

    `word-spacing: ${wordSpacing}px !important;`,

    textAlignment !== 'original'
      ? `text-align: ${textAlignment} !important;`
      : '',
  ].join('\n');

  // ========================================
  // Protected elements
  // ========================================

  const protectedElements = `
    nav,
    nav *,
    header,
    header *,
    footer,
    footer *,
    button,
    button *,
    input,
    textarea,
    select,
    option,
    pre,
    pre *,
    code,
    code *,
    kbd,
    samp,
    svg,
    svg *,
    canvas,
    [role="navigation"],
    [role="navigation"] *,
    [role="button"],
    [role="button"] *,
    [role="tab"],
    [role="tab"] *,
    [role="menu"],
    [role="menu"] *,
    [role="menuitem"],
    [role="menuitem"] *,
    [role="img"],
    [role="img"] *,
    [contenteditable="true"],
    [contenteditable="true"] *
  `;

  // ========================================
  // Generate final CSS
  // ========================================

  return `

    ${fontFaces}

    /* ====================================
       Main reading content
    ==================================== */

    :is(
      p,
      blockquote,
      article li,
      main li,
      [role="main"] li,
      dd,
      dt,
      figcaption,
      td,
      th
    ):not(
      ${protectedElements}
    ) {
      ${textStyles}
    }


    /* ====================================
       Nested reading content
    ==================================== */

    :is(
      p,
      blockquote,
      li,
      dd,
      dt,
      figcaption,
      td,
      th
    ) :is(
      span,
      a,
      strong,
      b,
      em,
      i,
      small,
      mark,
      cite,
      abbr,
      time
    ):not(
      ${protectedElements}
    ) {
      ${fontDeclaration}

      letter-spacing: inherit !important;
      word-spacing: inherit !important;
      line-height: inherit !important;
    }


    /* ====================================
       Consistent font across main content
    ==================================== */

    ${
      fontFamily !== 'original'
        ? `
          :is(
            main,
            article,
            [role="main"]
          ) :is(
            div,
            p,
            span,
            a,
            strong,
            b,
            em,
            i,
            small,
            li,
            dd,
            dt,
            blockquote,
            figcaption,
            td,
            th,
            h1,
            h2,
            h3,
            h4,
            h5,
            h6
          ):not(
            ${protectedElements}
          ) {
            ${fontDeclaration}
          }
        `
        : ''
    }


    /* ====================================
       Headings
    ==================================== */

    ${
      fontFamily !== 'original'
        ? `
          :is(
            h1,
            h2,
            h3,
            h4,
            h5,
            h6,
            [role="heading"]
          ):not(
            ${protectedElements}
          ) {
            ${fontDeclaration}

            letter-spacing: ${letterSpacing}px !important;
            word-spacing: ${wordSpacing}px !important;
          }

          :is(
            h1,
            h2,
            h3,
            h4,
            h5,
            h6,
            [role="heading"]
          ) :is(
            span,
            a,
            strong,
            b,
            em,
            i
          ):not(
            ${protectedElements}
          ) {
            ${fontDeclaration}
          }
        `
        : ''
    }


    /* ====================================
       Conservative reading width
    ==================================== */

    ${
      readingWidthEnabled
        ? `
          :is(
            article,
            main,
            [role="main"],
            .mw-parser-output,
            .mw-body-content,
            #mw-content-text,
            .article-content,
            .post-content,
            .entry-content
          ) :is(
            p,
            blockquote,
            ul,
            ol,
            dl
          ):not(
            nav *,
            header *,
            footer *,
            aside *,
            form *,
            table *,
            figure *,
            picture *,
            video *,
            audio *,
            iframe *,
            pre *,
            code *,
            button *,
            [data-lexiweb-overlay] *,
            [role="navigation"] *,
            [role="complementary"] *,
            [role="menu"] *,
            [role="menubar"] *,
            [role="menuitem"] *,
            [role="toolbar"] *,
            [role="dialog"] *,
            [role="button"] *,
            [role="tab"] *,
            [role="listbox"] *,
            [role="grid"] *,
            [role="application"] *,
            [contenteditable="true"] *,
            .sidebar *,
            [class*="sidebar"] *,
            .infobox *,
            .navbox *,
            .vertical-navbox *,
            .metadata *,
            .mw-editsection *,
            .dashboard *,
            [class*="dashboard"] *,
            .grid *,
            [class~="grid"] *,
            [class*="grid-"] *,
            [class*="grid_"] *
          ) {
            box-sizing: border-box !important;
            max-width: min(100%, ${readingWidth}ch) !important;
            ${centerReadingContent
              ? 'margin-inline: auto !important;'
              : ''}
          }
        `
        : ''
    }
  `;
}
