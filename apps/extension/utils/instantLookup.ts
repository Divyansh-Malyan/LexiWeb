export interface InstantLookupConfig { enabled: boolean; dictionaryEnabled?: boolean }

interface InstantLookupState { destroy(): void; summarize(text: string, range: Range): void }

export function openArticleSummary(text: string, anchor: Element): boolean {
  const state = (window as typeof window & { __lexiwebInstantLookup?: InstantLookupState }).__lexiwebInstantLookup;
  if (!state || !text.trim()) return false;
  const range = document.createRange();
  range.selectNode(anchor);
  state.summarize(text, range);
  return true;
}

export function runInstantLookup(config: InstantLookupConfig | null): void {
  const stateKey = '__lexiwebInstantLookup';
  type LookupMeaning = { partOfSpeech: string; definition: string; examples: string[]; synonyms: string[] };
  type LookupResult = { query: string; headword: string | null; meanings: LookupMeaning[]; matchedBy: string; latencyMs: number };
  const page = window as typeof window & { [stateKey]?: InstantLookupState };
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
  let activeAIConnection: { disconnect(): void; postMessage(message: unknown): void } | null = null;
  let floatingCardController: { constrain(): void; destroy(): void } | null = null;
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
    activeAIConnection?.disconnect();
    activeAIConnection = null;
    floatingCardController?.destroy();
    floatingCardController = null;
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
    if (root instanceof ShadowRoot && (root.host.id === 'lexiweb-selection-card' || root.host.id === 'lexiweb-selection-tools')) return true;
    return Boolean(element?.closest('input, textarea, select, button, code, pre, [contenteditable], [role="textbox"], .monaco-editor, .CodeMirror, #lexiweb-selection-card, #lexiweb-selection-tools'));
  };
  const position = () => {
    if (floatingCardController) { floatingCardController.constrain(); return; }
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
    host.id = 'lexiweb-selection-card';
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

  const openAIResult = (kind: 'simplify' | 'summarize', sourceText: string, range: Range) => {
    cleanupPopover();
    activeRange = range.cloneRange();
    host = document.createElement('div');
    hostKind = 'card';
    host.id = 'lexiweb-selection-card';
    host.style.cssText = 'position:fixed;z-index:2147483646;left:10px;top:10px;width:min(440px,calc(100vw - 20px));';
    const colors = getComputedStyle(document.body);
    if (colors.backgroundColor !== 'rgba(0, 0, 0, 0)') host.style.setProperty('--reader-background', colors.backgroundColor);
    host.style.setProperty('--reader-text', colors.color);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { color-scheme:light dark;font-family:Lexend,ui-sans-serif,system-ui,sans-serif; }
      .card { box-sizing:border-box;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;padding:16px;display:flex;flex-direction:column;border:1px solid color-mix(in srgb,var(--reader-text,#263d32) 16%,transparent);border-radius:16px;background:var(--reader-background,Canvas);color:var(--reader-text,CanvasText);box-shadow:0 14px 42px rgb(0 0 0 / 24%);font-size:14px;line-height:1.55; }
      header,.actions,.levels { display:flex;flex:none;align-items:center;gap:8px; }
      h2 { margin:0;font-size:18px;line-height:1.25; }
      button { border:1px solid color-mix(in srgb,var(--reader-text,CanvasText) 20%,transparent);border-radius:8px;padding:6px 9px;background:transparent;color:inherit;font:600 12px/1.2 inherit;cursor:pointer; }
      button:hover,.levels button[aria-pressed="true"] { border-color:#609b7d;background:color-mix(in srgb,#609b7d 14%,transparent); }
      button:focus-visible { outline:3px solid color-mix(in srgb,#609b7d 45%,transparent);outline-offset:2px; }
      .close { margin-left:auto;width:30px;height:30px;padding:0;font-size:20px; }
      .levels { margin-top:14px; }
      .output { flex:1;min-height:72px;margin:14px 0 0;padding-right:4px;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;overscroll-behavior:contain;user-select:text; }
      .status { flex:none;margin:8px 0 0;color:color-mix(in srgb,var(--reader-text,CanvasText) 65%,transparent);font-size:12px; }
      .error { color:#a23b32; }
      .actions { justify-content:flex-end;margin-top:14px; }
      [hidden] { display:none !important; }
    `;
    const card = document.createElement('section');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    const isSummary = kind === 'summarize';
    card.setAttribute('aria-label', isSummary ? 'Text summary' : 'Simplified text');
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.textContent = isSummary ? 'Summary' : 'Simplified text';
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'close'; close.setAttribute('aria-label', isSummary ? 'Close summary' : 'Close simplification'); close.textContent = '×';
    close.addEventListener('click', cleanupPopover);
    header.append(title, close);
    const levels = document.createElement('div'); levels.className = 'levels'; levels.setAttribute('aria-label', isSummary ? 'Summary format' : 'Simplification level');
    const simple = document.createElement('button'); simple.type = 'button'; simple.textContent = isSummary ? 'Key points' : 'Simple';
    const verySimple = document.createElement('button'); verySimple.type = 'button'; verySimple.textContent = isSummary ? 'Paragraph' : 'Very simple';
    const output = document.createElement('div'); output.className = 'output'; output.setAttribute('aria-live', 'polite');
    const status = document.createElement('p'); status.className = 'status';
    const actions = document.createElement('div'); actions.className = 'actions';
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'Retry'; retry.hidden = true;
    const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy'; copy.disabled = true;
    actions.append(retry, copy); levels.append(simple, verySimple); card.append(header, levels, output, status, actions); root.append(style, card);
    (document.querySelector('.reader-page') ?? document.documentElement).append(host);
    const floatingFactory = (window as typeof window & {
      __lexiwebCreateFloatingCardController?: (options: {
        host: HTMLElement; root: ShadowRoot; header: HTMLElement; anchor: () => DOMRect;
        minimum?: { width: number; height: number }; defaultWidth?: number; defaultHeight?: number; label?: string;
      }) => { constrain(): void; destroy(): void };
    }).__lexiwebCreateFloatingCardController;
    floatingCardController = floatingFactory?.({
      host,
      root,
      header,
      anchor: () => range.getBoundingClientRect(),
      minimum: { width: 300, height: 240 },
      defaultWidth: 440,
      defaultHeight: 360,
      label: isSummary ? 'summary card' : 'simplification card',
    }) ?? null;
    const revision = ++requestRevision;
    let level: 'simple' | 'very_simple' = 'simple';
    let requestId = '';
    let outputText = '';
    const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: {
      connect(options: { name: string }): { postMessage(message: unknown): void; disconnect(): void; onMessage: { addListener(listener: (message: unknown) => void): void } };
    } } }).chrome?.runtime;
    const generate = (nextLevel: 'simple' | 'very_simple') => {
      level = nextLevel;
      activeAIConnection?.disconnect();
      activeAIConnection = null;
      requestId = crypto.randomUUID();
      outputText = '';
      output.textContent = '';
      status.textContent = 'Checking local AI…'; status.className = 'status';
      retry.hidden = true; copy.disabled = true;
      simple.setAttribute('aria-pressed', String(level === 'simple'));
      verySimple.setAttribute('aria-pressed', String(level === 'very_simple'));
      if (!runtime) { status.textContent = 'Local AI is unavailable in this page.'; status.className = 'status error'; retry.hidden = false; return; }
      const connection = runtime.connect({ name: 'lexiweb-ai' });
      activeAIConnection = connection;
      connection.onMessage.addListener((value: unknown) => {
        if (revision !== requestRevision || !value || typeof value !== 'object') return;
        const event = value as { type?: string; requestId?: string; state?: string; text?: string; message?: string };
        if (event.requestId !== requestId) return;
        if (event.type === 'state') status.textContent = event.state === 'checking' ? 'Checking local AI…' : (isSummary ? 'Preparing summary…' : 'Simplifying…');
        if (event.type === 'progress' && event.message) status.textContent = event.message;
        if (event.type === 'chunk' && typeof event.text === 'string') { outputText += event.text; output.append(document.createTextNode(event.text)); }
        if (event.type === 'done') {
          if (isSummary && level === 'simple') {
            const points = outputText.split(/\n+/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
            if (points.length) {
              output.replaceChildren();
              const list = document.createElement('ul');
              points.forEach((point) => { const item = document.createElement('li'); item.textContent = point; list.append(item); });
              output.append(list);
            }
          }
          status.textContent = 'Complete'; copy.disabled = !outputText; connection.disconnect(); activeAIConnection = null;
        }
        if (event.type === 'cancelled') { status.textContent = 'Cancelled'; connection.disconnect(); activeAIConnection = null; }
        if (event.type === 'error') { status.textContent = event.message || (isSummary ? 'Summarization failed.' : 'Simplification failed.'); status.className = 'status error'; retry.hidden = false; connection.disconnect(); activeAIConnection = null; }
      });
      connection.postMessage(isSummary
        ? { type: 'summarize', requestId, text: sourceText, format: level === 'simple' ? 'key_points' : 'paragraph' }
        : { type: 'simplify', requestId, text: sourceText, level });
    };
    simple.addEventListener('click', () => { if (level !== 'simple') generate('simple'); });
    verySimple.addEventListener('click', () => { if (level !== 'very_simple') generate('very_simple'); });
    retry.addEventListener('click', () => generate(level));
    copy.addEventListener('click', () => { void navigator.clipboard.writeText(outputText).then(() => { copy.textContent = 'Copied'; window.setTimeout(() => { copy.textContent = 'Copy'; }, 1200); }); });
    requestAnimationFrame(position);
    generate(level);
  };

  const narrateSelection = (text: string) => {
    const runtime = (globalThis as typeof globalThis & { chrome?: { runtime?: { sendMessage(message: unknown): Promise<unknown> } } }).chrome?.runtime;
    if (!runtime) return;
    void runtime.sendMessage({ type: 'LEXIWEB_NARRATE_CAPTURED_SELECTION', text }).then(() => cleanupPopover()).catch(() => {});
  };

  const showSelectionToolbar = (text: string, word: string | null, range: Range) => {
    cleanupPopover();
    activeRange = range.cloneRange();
    host = document.createElement('div');
    hostKind = 'button';
    host.id = 'lexiweb-selection-tools';
    host.style.cssText = 'position:fixed;z-index:2147483646;left:10px;top:10px;';
    const colors = getComputedStyle(document.body);
    if (colors.backgroundColor !== 'rgba(0, 0, 0, 0)') host.style.setProperty('--reader-background', colors.backgroundColor);
    host.style.setProperty('--reader-text', colors.color);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { font-family:Lexend,ui-sans-serif,system-ui,sans-serif; }
      .tools { display:flex;align-items:center;padding:3px;border:1px solid color-mix(in srgb,var(--reader-text,#263d32) 18%,transparent);border-radius:999px;background:var(--reader-background,Canvas);color:var(--reader-text,CanvasText);box-shadow:0 6px 20px rgb(0 0 0 / 20%); }
      button { display:flex;align-items:center;gap:5px;padding:6px 9px;border:0;border-radius:999px;background:transparent;color:inherit;font:600 12px/1.2 inherit;cursor:pointer; }
      button:hover { border-color:#609b7d; }
      button:focus-visible { outline:3px solid color-mix(in srgb,#609b7d 45%,transparent);outline-offset:2px; }
      svg { width:15px;height:15px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.8; }
    `;
    const capturedRange = range.cloneRange();
    const tools = document.createElement('div'); tools.className = 'tools'; tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', 'Selected text actions');
    const addAction = (label: string, action: () => void) => { const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.addEventListener('pointerdown', (event) => event.preventDefault()); button.addEventListener('click', action); tools.append(button); };
    if (word && config.dictionaryEnabled !== false) addAction('Look up', () => openDefinition(word, capturedRange));
    addAction('Listen', () => narrateSelection(text));
    addAction('Simplify', () => openAIResult('simplify', text, capturedRange));
    addAction('Summarize', () => openAIResult('summarize', text, capturedRange));
    root.append(style, tools);
    (document.querySelector('.reader-page') ?? document.documentElement).append(host);
    requestAnimationFrame(position);
  };

  const captureSelection = (): { text: string; word: string | null; range: Range } | null => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed || isExcluded(selection.anchorNode) || isExcluded(selection.focusNode)) return null;
    const text = selection.toString();
    if (!text.trim() || text.length > 8_000) return null;
    return { text, word: normalizeSelection(text), range: selection.getRangeAt(0).cloneRange() };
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
    if (captured?.word && config.dictionaryEnabled !== false) openDefinition(captured.word, captured.range);
    else if (captured) showSelectionToolbar(captured.text, captured.word, captured.range);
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
      if (!current || current.text !== captured.text) return;
      showSelectionToolbar(captured.text, captured.word, captured.range);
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
  const handleScroll = () => { clearSelectionTimer(); if (hostKind === 'card') position(); else cleanupPopover(); };
  const handleResize = () => position();
  document.addEventListener('dblclick', handleDoubleClick);
  document.addEventListener('click', handleLinkClick, true);
  document.addEventListener('mouseup', handleMouseUp);
  document.addEventListener('selectionchange', handleSelectionChange);
  document.addEventListener('pointerdown', handlePointerDown, true);
  document.addEventListener('keydown', handleKeyDown);
  window.addEventListener('scroll', handleScroll, true);
  window.addEventListener('resize', handleResize);
  page[stateKey] = { summarize: (text, range) => openAIResult('summarize', text, range), destroy() {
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
