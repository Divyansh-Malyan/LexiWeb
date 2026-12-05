import type {
  FocusColor,
  FocusTracking,
} from '../types/preferences';

export interface FocusModeConfig {
  height: number;
  opacity: number;
  color: FocusColor;
  tracking: FocusTracking;
  zIndex?: number;
  topInset?: number;
}

export function runFocusMode(
  config: FocusModeConfig | null,
  onExit?: () => void
) {
  type FocusState = {
    host: HTMLDivElement | null;
    top: HTMLDivElement | null;
    bottom: HTMLDivElement | null;
    frame: number | null;
    centerY: number;
    config: FocusModeConfig;
    onExit: (() => void) | null;
    onPointerMove: (event: PointerEvent) => void;
    onKeyDown: (event: KeyboardEvent) => void;
    onResize: () => void;
  };

  const page = window as Window & {
    __lexiwebFocusModeState?: FocusState;
  };
  const existing = page.__lexiwebFocusModeState;

  function removeState(state: FocusState) {
    document.removeEventListener('pointermove', state.onPointerMove);
    document.removeEventListener('keydown', state.onKeyDown, true);
    window.removeEventListener('resize', state.onResize);
    if (state.frame !== null) cancelAnimationFrame(state.frame);
    state.host?.remove();
    delete page.__lexiwebFocusModeState;
  }

  if (!config) {
    if (existing) removeState(existing);
    return;
  }

  function ensureElements(state: FocusState) {
    if (state.host?.isConnected && state.top && state.bottom) return;

    const host = document.createElement('div');
    host.dataset.lexiwebOverlay = 'focus-mode';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = [
      'position:fixed',
      'inset:0',
      'width:100vw',
      'height:100vh',
      'pointer-events:none',
      `z-index:${state.config.zIndex ?? 2147483646}`,
      'overflow:hidden',
      'contain:strict',
    ].join(';');

    const shadow = host.attachShadow({ mode: 'closed' });
    const top = document.createElement('div');
    const bottom = document.createElement('div');
    for (const region of [top, bottom]) {
      region.setAttribute('aria-hidden', 'true');
      region.style.cssText = [
        'position:absolute',
        'left:0',
        'width:100%',
        'pointer-events:none',
        'will-change:transform,height',
      ].join(';');
      shadow.appendChild(region);
    }

    (document.documentElement ?? document.body).appendChild(host);
    state.host = host;
    state.top = top;
    state.bottom = bottom;
  }

  function render(state: FocusState) {
    ensureElements(state);
    if (!state.top || !state.bottom) return;

    if (state.host) {
      state.host.style.zIndex = String(state.config.zIndex ?? 2147483646);
    }
    const inset = Math.min(
      window.innerHeight,
      Math.max(0, state.config.topInset ?? 0)
    );
    const availableHeight = Math.max(0, window.innerHeight - inset);
    const height = Math.min(
      availableHeight,
      Math.min(400, Math.max(40, state.config.height))
    );
    const half = height / 2;
    state.centerY = Math.min(
      Math.max(inset + half, state.centerY),
      Math.max(inset + half, window.innerHeight - half)
    );
    const windowTop = Math.max(inset, state.centerY - half);
    const windowBottom = Math.min(window.innerHeight, windowTop + height);
    const color = state.config.color === 'white' ? '#ffffff' : '#000000';
    const opacity = String(
      Math.min(90, Math.max(0, state.config.opacity)) / 100
    );

    state.top.style.top = `${inset}px`;
    state.top.style.height = `${Math.max(0, windowTop - inset)}px`;
    state.top.style.backgroundColor = color;
    state.top.style.opacity = opacity;
    state.bottom.style.top = '0';
    state.bottom.style.height = `${Math.max(0, window.innerHeight - windowBottom)}px`;
    state.bottom.style.backgroundColor = color;
    state.bottom.style.opacity = opacity;
    state.bottom.style.transform = `translate3d(0, ${windowBottom}px, 0)`;
  }

  function schedule(state: FocusState) {
    if (state.frame !== null) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = null;
      render(state);
    });
  }

  function isInteractive(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest([
      'input', 'textarea', 'select', 'button', 'a',
      '[contenteditable="true"]', '[role="dialog"]',
      '[role="textbox"]', '[role="combobox"]', '[role="listbox"]',
      '[role="menu"]', '[role="slider"]', '[role="spinbutton"]',
    ].join(',')));
  }

  function persistQuickExit() {
    const style = document.getElementById('lexiweb-reading-style');
    if (style?.dataset.preferences) {
      try {
        const applied = JSON.parse(style.dataset.preferences) as Record<string, unknown>;
        applied.focusEnabled = false;
        style.dataset.preferences = JSON.stringify(applied);
      } catch {
        // A malformed marker must not prevent cleanup.
      }
    }

    type StorageArea = {
      get: (key: string) => Promise<Record<string, unknown>>;
      set: (items: Record<string, unknown>) => Promise<void>;
    };
    const extension = globalThis as typeof globalThis & {
      chrome?: { storage?: { local?: StorageArea } };
    };
    const storage = extension.chrome?.storage?.local;
    if (!storage) return;

    const key = `lexiweb:site:${window.location.origin}`;
    void storage.get(key).then((result) => {
      const value = result[key];
      if (!value || typeof value !== 'object') return;
      const site = value as {
        preferences?: Record<string, unknown>;
      };
      void storage.set({
        [key]: {
          ...site,
          preferences: {
            ...site.preferences,
            focusEnabled: false,
          },
          updatedAt: Date.now(),
        },
      });
    }).catch(() => {});
  }

  if (existing) {
    existing.config = config;
    existing.onExit = onExit ?? null;
    schedule(existing);
    return;
  }

  const state: FocusState = {
    host: null,
    top: null,
    bottom: null,
    frame: null,
    centerY: window.innerHeight / 2,
    config,
    onExit: onExit ?? null,
    onPointerMove: () => {},
    onKeyDown: () => {},
    onResize: () => {},
  };

  state.onPointerMove = (event) => {
    if (state.config.tracking !== 'mouse' || event.pointerType === 'touch') return;
    state.centerY = event.clientY;
    schedule(state);
  };
  state.onKeyDown = (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isInteractive(event.target)) return;

    if (event.key === 'Escape') {
      if (state.onExit) state.onExit();
      else persistQuickExit();
      removeState(state);
      return;
    }

    if (
      state.config.tracking !== 'keyboard' ||
      (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
    ) return;

    event.preventDefault();
    state.centerY += event.key === 'ArrowUp' ? -20 : 20;
    schedule(state);
  };
  state.onResize = () => schedule(state);

  page.__lexiwebFocusModeState = state;
  document.addEventListener('pointermove', state.onPointerMove, { passive: true });
  document.addEventListener('keydown', state.onKeyDown, true);
  window.addEventListener('resize', state.onResize, { passive: true });
  render(state);
}
