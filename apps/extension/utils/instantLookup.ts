export interface InstantLookupConfig { enabled: boolean }

export function runInstantLookup(config: InstantLookupConfig | null): void {
  const stateKey = '__lexiwebInstantLookup';
  type LookupMeaning = { partOfSpeech: string; definition: string; examples: string[]; synonyms: string[] };
  type LookupResult = { query: string; headword: string | null; meanings: LookupMeaning[]; matchedBy: string; latencyMs: number };
  type LookupState = { destroy(): void };
  const page = window as typeof window & { [stateKey]?: LookupState };
  page[stateKey]?.destroy();
  delete page[stateKey];
  if (!config?.enabled) return;

  let host: HTMLDivElement | null = null;
  let hostKind: 'button' | 'card' | null = null;
  let activeRange: Range | null = null;
  let requestRevision = 0;
  let selectionTimer: number | null = null;
  let navigationTimer: number | null = null;
  let pendingLink: HTMLAnchorElement | null = null;
  let replayingLink = false;
  let selectionInProgress = false;
  let selectionChangedDuringPointer = false;
  let suppressSelectionButtonUntil = 0;
  const clearSelectionTimer = () => {
    if (selectionTimer !== null) window.clearTimeout(selectionTimer);
    selectionTimer = null;
  };
  const clearNavigationTimer = () => {
    if (navigationTimer !== null) window.clearTimeout(navigationTimer);
    navigationTimer = null;
    pendingLink = null;
  };
  const cleanupPopover = () => {
    requestRevision += 1;
    host?.remove();
    host = null;
    hostKind = null;
    activeRange = null;
  };
  const normalizeSelection = (value: string) => {
    const word = value.normalize('NFKC').replace(/[‘’]/g, "'")
      .replace(/^[\s"“”'()[\]{}.,;:!?]+|[\s"“”'()[\]{}.,;:!?]+$/gu, '')
      .replace(/\s+/g, ' ').trim();
    return word && word.length <= 80 && /^[\p{L}\p{M}]+(?:[' -][\p{L}\p{M}]+){0,3}$/u.test(word) ? word : null;
  };
  const isExcluded = (node: Node | null) => {
    const element = node instanceof Element ? node : node?.parentElement;
    const root = element?.getRootNode();
    if (root instanceof ShadowRoot && (root.host.id === 'lexiweb-dictionary-card' || root.host.id === 'lexiweb-dictionary-lookup')) return true;
    return Boolean(element?.closest('input, textarea, select, button, code, pre, [contenteditable], [role="textbox"], .monaco-editor, .CodeMirror, #lexiweb-dictionary-card, #lexiweb-dictionary-lookup'));
  };
  const position = () => {
    if (!host || !activeRange) return;
    const anchor = activeRange.getBoundingClientRect();
    const card = host.getBoundingClientRect();
    const gap = 8;
    const margin = 10;
    let left = anchor.left + anchor.width / 2 - card.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - card.width - margin));
    let top = anchor.bottom + gap;
    if (top + card.height > window.innerHeight - margin) top = anchor.top - card.height - gap;
    top = Math.max(margin, Math.min(top, window.innerHeight - card.height - margin));
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
  };
  const createCard = (word: string) => {
    host = document.createElement('div');
    hostKind = 'card';
    host.id = 'lexiweb-dictionary-card';
    host.style.cssText = 'position:fixed;z-index:2147483646;left:10px;top:10px;width:min(360px,calc(100vw - 20px));';
    const pageColors = getComputedStyle(document.body);
    if (pageColors.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      host.style.setProperty('--reader-background', pageColors.backgroundColor);
    }
    host.style.setProperty('--reader-text', pageColors.color);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { color-scheme: light dark; font-family: Lexend, ui-sans-serif, system-ui, sans-serif; }
      .card { box-sizing:border-box; max-height:min(430px,calc(100vh - 20px)); overflow:auto; padding:16px; border:1px solid color-mix(in srgb,var(--reader-text,#263d32) 16%,transparent); border-radius:16px; background:var(--reader-background,Canvas); color:var(--reader-text,CanvasText); box-shadow:0 14px 42px rgb(0 0 0 / 24%); font-size:14px; line-height:1.45; }
      header { display:flex; align-items:start; gap:12px; }
      h2 { margin:0; font-size:20px; line-height:1.2; overflow-wrap:anywhere; }
      button { border:1px solid color-mix(in srgb,var(--reader-text,CanvasText) 20%,transparent); border-radius:8px; background:transparent; color:inherit; font:inherit; cursor:pointer; }
      button:focus-visible { outline:3px solid color-mix(in srgb,#609b7d 45%,transparent); outline-offset:2px; }
      .close { flex:none; width:30px; height:30px; margin-left:auto; font-size:20px; line-height:1; }
      .match { margin:3px 0 0; color:color-mix(in srgb,var(--reader-text,CanvasText) 65%,transparent); font-size:11px; }
      ol { margin:14px 0 0; padding:0; list-style:none; }
      li + li { margin-top:13px; padding-top:13px; border-top:1px solid color-mix(in srgb,var(--reader-text,CanvasText) 12%,transparent); }
      .pos { color:#4d8068; font-size:11px; font-style:italic; font-weight:700; text-transform:lowercase; }
      p { margin:4px 0 0; }
      .example { color:color-mix(in srgb,var(--reader-text,CanvasText) 72%,transparent); font-style:italic; }
      .synonyms { font-size:12px; }
      .more { margin-top:14px; padding:6px 9px; color:#315b49; font-weight:700; }
      footer { margin-top:14px; color:color-mix(in srgb,var(--reader-text,CanvasText) 55%,transparent); font-size:10px; }
      .loading,.empty { margin:14px 0 2px; }
      [hidden] { display:none !important; }
    `;
    const card = document.createElement('section');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', `Dictionary definition for ${word}`);
    const header = document.createElement('header');
    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = word;
    const match = document.createElement('p');
    match.className = 'match';
    titleWrap.append(title, match);
    const close = document.createElement('button');
    close.className = 'close';
    close.type = 'button';
    close.setAttribute('aria-label', 'Close definition');
    close.textContent = '×';
    close.addEventListener('click', cleanupPopover);
    header.append(titleWrap, close);
    const body = document.createElement('div');
    body.className = 'loading';
    body.textContent = 'Looking up…';
    const footer = document.createElement('footer');
    footer.textContent = 'Open English WordNet 2025 · CC BY 4.0';
    card.append(header, body, footer);
    root.append(style, card);
    (document.querySelector('.reader-page') ?? document.documentElement).append(host);
    return { body, match, root };
  };
  const render = (word: string, result: LookupResult, view: ReturnType<typeof createCard>) => {
    view.body.remove();
    if (!result.headword || !result.meanings.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = `No offline definition found for “${word}”.`;
      view.root.querySelector('.card')?.insertBefore(empty, view.root.querySelector('footer'));
      position();
      return;
    }
    if (result.headword.toLocaleLowerCase('en-US') !== word.toLocaleLowerCase('en-US')) {
      view.match.textContent = `Dictionary headword: ${result.headword}`;
    }
    const list = document.createElement('ol');
    result.meanings.forEach((meaning, index) => {
      const item = document.createElement('li');
      if (index >= 3) item.hidden = true;
      const pos = document.createElement('div');
      pos.className = 'pos';
      pos.textContent = meaning.partOfSpeech;
      const definition = document.createElement('p');
      definition.textContent = meaning.definition;
      item.append(pos, definition);
      if (meaning.examples[0]) {
        const example = document.createElement('p');
        example.className = 'example';
        example.textContent = `“${meaning.examples[0]}”`;
        item.append(example);
      }
      if (meaning.synonyms.length) {
        const synonyms = document.createElement('p');
        synonyms.className = 'synonyms';
        synonyms.textContent = `Synonyms: ${meaning.synonyms.slice(0, 6).join(', ')}`;
        item.append(synonyms);
      }
      list.append(item);
    });
    const card = view.root.querySelector('.card');
    card?.insertBefore(list, view.root.querySelector('footer'));
    if (result.meanings.length > 3) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'more';
      more.textContent = `More meanings (${result.meanings.length - 3})`;
      more.addEventListener('click', () => {
        list.querySelectorAll<HTMLElement>('li[hidden]').forEach((item) => { item.hidden = false; });
        more.remove();
        position();
      });
      card?.insertBefore(more, view.root.querySelector('footer'));
    }
    console.debug('[LexiWeb dictionary] lookup', { term: word, matchedBy: result.matchedBy, latencyMs: result.latencyMs });
    position();
  };

  const openDefinition = (word: string, range: Range) => {
    cleanupPopover();
    activeRange = range.cloneRange();
    const revision = ++requestRevision;
    const view = createCard(word);
    requestAnimationFrame(position);
    const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { sendMessage(message: unknown): Promise<unknown> } } }).chrome?.runtime;
    if (!runtime) {
      render(word, { query: word, headword: null, meanings: [], matchedBy: 'none', latencyMs: 0 }, view);
      return;
    }
    const requestId = crypto.randomUUID();
    void runtime.sendMessage({ type: 'LEXIWEB_DICTIONARY_LOOKUP', requestId, term: word }).then((response: unknown) => {
      if (revision !== requestRevision || !response || typeof response !== 'object' || !('result' in response)) return;
      render(word, response.result as LookupResult, view);
    }).catch(() => {
      if (revision === requestRevision) render(word, { query: word, headword: null, meanings: [], matchedBy: 'none', latencyMs: 0 }, view);
    });
  };

  const showLookupButton = (word: string, range: Range) => {
    cleanupPopover();
    activeRange = range.cloneRange();
    host = document.createElement('div');
    hostKind = 'button';
    host.id = 'lexiweb-dictionary-lookup';
    host.style.cssText = 'position:fixed;z-index:2147483646;left:10px;top:10px;';
    const colors = getComputedStyle(document.body);
    if (colors.backgroundColor !== 'rgba(0, 0, 0, 0)') host.style.setProperty('--reader-background', colors.backgroundColor);
    host.style.setProperty('--reader-text', colors.color);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { font-family:Lexend,ui-sans-serif,system-ui,sans-serif; }
      button { display:flex;align-items:center;gap:6px;padding:7px 10px;border:1px solid color-mix(in srgb,var(--reader-text,#263d32) 18%,transparent);border-radius:999px;background:var(--reader-background,Canvas);color:var(--reader-text,CanvasText);box-shadow:0 6px 20px rgb(0 0 0 / 20%);font:600 12px/1.2 inherit;cursor:pointer; }
      button:hover { border-color:#609b7d; }
      button:focus-visible { outline:3px solid color-mix(in srgb,#609b7d 45%,transparent);outline-offset:2px; }
      svg { width:15px;height:15px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.8; }
    `;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `Look up ${word}`);
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5Z"/></svg><span>Look up</span>';
    const capturedRange = range.cloneRange();
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', () => openDefinition(word, capturedRange));
    root.append(style, button);
    (document.querySelector('.reader-page') ?? document.documentElement).append(host);
    requestAnimationFrame(position);
  };

  const captureSelection = (): { word: string; range: Range } | null => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed || isExcluded(selection.anchorNode) || isExcluded(selection.focusNode)) return null;
    const word = normalizeSelection(selection.toString());
    if (!word) return null;
    return { word, range: selection.getRangeAt(0).cloneRange() };
  };

  const eligibleLink = (target: EventTarget | null): HTMLAnchorElement | null => {
    const element = target instanceof Element ? target : null;
    const link = element?.closest<HTMLAnchorElement>('a[href]') ?? null;
    if (!link || link.hasAttribute('download')) return null;
    const href = link.getAttribute('href') ?? '';
    if (!href || /^javascript:/i.test(href)) return null;
    if (link.closest('.reader-article')) return link;
    try {
      const url = new URL(link.href, location.href);
      const targetName = link.target || '_self';
      return url.origin === location.origin && targetName === '_self' ? link : null;
    } catch {
      return null;
    }
  };
  const handleDoubleClick = (event: MouseEvent) => {
    if (event.button !== 0 || isExcluded(event.target as Node)) return;
    const link = (event.target as Element | null)?.closest?.('a[href]');
    if (link && !eligibleLink(event.target)) return;
    clearSelectionTimer();
    clearNavigationTimer();
    suppressSelectionButtonUntil = performance.now() + 350;
    if (link) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    const captured = captureSelection();
    if (captured) openDefinition(captured.word, captured.range);
  };

  const handleLinkClick = (event: MouseEvent) => {
    if (replayingLink || event.button !== 0 || event.detail === 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = eligibleLink(event.target);
    if (!link) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    clearNavigationTimer();
    pendingLink = link;
    if (event.detail >= 2) return;
    navigationTimer = window.setTimeout(() => {
      const target = pendingLink;
      clearNavigationTimer();
      if (!target?.isConnected) return;
      replayingLink = true;
      target.click();
      replayingLink = false;
    }, 300);
  };

  const scheduleSelectionButton = () => {
    clearSelectionTimer();
    if (performance.now() < suppressSelectionButtonUntil) return;
    const captured = captureSelection();
    if (!captured) {
      if (hostKind === 'button') cleanupPopover();
      return;
    }
    selectionTimer = window.setTimeout(() => {
      selectionTimer = null;
      if (performance.now() < suppressSelectionButtonUntil) return;
      const current = captureSelection();
      if (!current || current.word !== captured.word) return;
      showLookupButton(captured.word, captured.range);
    }, 300);
  };

  const handleMouseUp = (event: MouseEvent) => {
    if (event.button === 0) selectionInProgress = false;
    if (event.button === 0 && selectionChangedDuringPointer && !isExcluded(event.target as Node)) scheduleSelectionButton();
    selectionChangedDuringPointer = false;
  };
  const handleSelectionChange = () => {
    clearSelectionTimer();
    if (hostKind === 'button') cleanupPopover();
    if (selectionInProgress) selectionChangedDuringPointer = true;
    if (!selectionInProgress) scheduleSelectionButton();
  };
  const handlePointerDown = (event: PointerEvent) => {
    if (event.button === 0 && (!host || (event.target !== host && !host.contains(event.target as Node)))) {
      selectionInProgress = true;
      selectionChangedDuringPointer = false;
    }
    if (host && event.target !== host && !host.contains(event.target as Node)) cleanupPopover();
  };
  const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { clearSelectionTimer(); clearNavigationTimer(); cleanupPopover(); } };
  const handleScroll = () => { clearSelectionTimer(); cleanupPopover(); };
  const handleResize = () => position();
  document.addEventListener('dblclick', handleDoubleClick);
  document.addEventListener('click', handleLinkClick, true);
  document.addEventListener('mouseup', handleMouseUp);
  document.addEventListener('selectionchange', handleSelectionChange);
  document.addEventListener('pointerdown', handlePointerDown, true);
  document.addEventListener('keydown', handleKeyDown);
  window.addEventListener('scroll', handleScroll, true);
  window.addEventListener('resize', handleResize);
  page[stateKey] = { destroy() {
    clearSelectionTimer();
    clearNavigationTimer();
    cleanupPopover();
    document.removeEventListener('dblclick', handleDoubleClick);
    document.removeEventListener('click', handleLinkClick, true);
    document.removeEventListener('mouseup', handleMouseUp);
    document.removeEventListener('selectionchange', handleSelectionChange);
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('scroll', handleScroll, true);
    window.removeEventListener('resize', handleResize);
  } };
}
