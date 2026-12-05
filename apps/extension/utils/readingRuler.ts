import type { RulerColor } from '../types/preferences';

export interface ReadingRulerConfig {
  height: number;
  opacity: number;
  color: RulerColor;
  zIndex?: number;
}

export function runReadingRuler(
  config: ReadingRulerConfig | null
) {
  type RulerState = {
    host: HTMLDivElement | null;
    ruler: HTMLDivElement | null;
    frame: number | null;
    pointerY: number;
    visible: boolean;
    config: ReadingRulerConfig;
    onPointerMove: (event: PointerEvent) => void;
    onPointerOut: (event: PointerEvent) => void;
    onWindowBlur: () => void;
    onResize: () => void;
  };

  const page = window as Window & {
    __lexiwebReadingRulerState?: RulerState;
  };
  const existing = page.__lexiwebReadingRulerState;

  function removeState(state: RulerState) {
    document.removeEventListener('pointermove', state.onPointerMove);
    document.removeEventListener('pointerout', state.onPointerOut);
    window.removeEventListener('blur', state.onWindowBlur);
    window.removeEventListener('resize', state.onResize);

    if (state.frame !== null) {
      cancelAnimationFrame(state.frame);
    }

    state.host?.remove();
    delete page.__lexiwebReadingRulerState;
  }

  if (!config) {
    if (existing) removeState(existing);
    return;
  }

  const colors: Record<RulerColor, string> = {
    yellow: '#f4d35e',
    green: '#83c5a0',
    blue: '#9bc5f5',
    pink: '#efb0c9',
    purple: '#b8a4ef',
  };

  function ensureElements(state: RulerState) {
    if (state.host?.isConnected && state.ruler) return;

    const host = document.createElement('div');
    host.dataset.lexiwebOverlay = 'reading-ruler';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = [
      'position:fixed',
      'inset:0',
      'width:100vw',
      'height:100vh',
      'pointer-events:none',
      `z-index:${state.config.zIndex ?? 2147483647}`,
      'overflow:hidden',
      'contain:strict',
    ].join(';');

    const shadow = host.attachShadow({ mode: 'closed' });
    const ruler = document.createElement('div');
    ruler.setAttribute('aria-hidden', 'true');
    ruler.style.cssText = [
      'position:absolute',
      'left:0',
      'top:0',
      'width:100%',
      'pointer-events:none',
      'will-change:transform',
      'display:none',
    ].join(';');
    shadow.appendChild(ruler);
    (document.documentElement ?? document.body).appendChild(host);
    state.host = host;
    state.ruler = ruler;
  }

  function render(state: RulerState) {
    ensureElements(state);
    const ruler = state.ruler;
    if (!ruler) return;

    const height = Math.min(100, Math.max(20, state.config.height));
    if (state.host) {
      state.host.style.zIndex = String(state.config.zIndex ?? 2147483647);
    }
    const maximumTop = Math.max(0, window.innerHeight - height);
    const top = Math.min(maximumTop, Math.max(0, state.pointerY - height / 2));
    ruler.style.height = `${height}px`;
    ruler.style.backgroundColor = colors[state.config.color];
    ruler.style.opacity = String(
      Math.min(70, Math.max(10, state.config.opacity)) / 100
    );
    ruler.style.transform = `translate3d(0, ${top}px, 0)`;
    ruler.style.display = state.visible ? 'block' : 'none';
  }

  function schedule(state: RulerState) {
    if (state.frame !== null) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = null;
      render(state);
    });
  }

  if (existing) {
    existing.config = config;
    schedule(existing);
    return;
  }

  const state: RulerState = {
    host: null,
    ruler: null,
    frame: null,
    pointerY: window.innerHeight / 2,
    visible: false,
    config,
    onPointerMove: () => {},
    onPointerOut: () => {},
    onWindowBlur: () => {},
    onResize: () => {},
  };

  state.onPointerMove = (event) => {
    if (event.pointerType === 'touch') return;
    state.pointerY = event.clientY;
    state.visible = true;
    schedule(state);
  };
  state.onPointerOut = (event) => {
    if (event.relatedTarget !== null) return;
    state.visible = false;
    schedule(state);
  };
  state.onWindowBlur = () => {
    state.visible = false;
    schedule(state);
  };
  state.onResize = () => schedule(state);

  page.__lexiwebReadingRulerState = state;
  document.addEventListener('pointermove', state.onPointerMove, { passive: true });
  document.addEventListener('pointerout', state.onPointerOut, { passive: true });
  window.addEventListener('blur', state.onWindowBlur);
  window.addEventListener('resize', state.onResize, { passive: true });
  render(state);
}
