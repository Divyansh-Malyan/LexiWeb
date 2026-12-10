export interface FloatingCardState {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingCardController {
  constrain(): void;
  destroy(): void;
  getState(): FloatingCardState;
}

export function installFloatingCardGeometry(): void {
  const scope = window as typeof window & { __lexiwebFloatingCardGeometry?: unknown };
  const clamp = (value: number, minimum: number, maximum: number) => (
    Math.min(Math.max(value, minimum), Math.max(minimum, maximum))
  );
  const constrain = (
    value: { x: number; y: number; width: number; height: number },
    bounds: { left: number; top: number; width: number; height: number },
    minimum: { width: number; height: number },
    margin: number
  ) => {
    const availableWidth = Math.max(1, bounds.width - margin * 2);
    const availableHeight = Math.max(1, bounds.height - margin * 2);
    const minWidth = Math.min(minimum.width, availableWidth);
    const minHeight = Math.min(minimum.height, availableHeight);
    const width = clamp(value.width, minWidth, availableWidth);
    const height = clamp(value.height, minHeight, availableHeight);
    return {
      x: clamp(value.x, bounds.left + margin, bounds.left + bounds.width - margin - width),
      y: clamp(value.y, bounds.top + margin, bounds.top + bounds.height - margin - height),
      width,
      height,
    };
  };
  const resize = (
    start: { x: number; y: number; width: number; height: number },
    deltaX: number,
    deltaY: number,
    direction: string,
    bounds: { left: number; top: number; width: number; height: number },
    minimum: { width: number; height: number },
    margin: number
  ) => {
    const next = { ...start };
    if (direction.includes('e')) next.width += deltaX;
    if (direction.includes('s')) next.height += deltaY;
    if (direction.includes('w')) { next.x += deltaX; next.width -= deltaX; }
    if (direction.includes('n')) { next.y += deltaY; next.height -= deltaY; }
    const right = start.x + start.width;
    const bottom = start.y + start.height;
    const constrained = constrain(next, bounds, minimum, margin);
    if (direction.includes('w')) {
      constrained.x = clamp(right - constrained.width, bounds.left + margin, right - Math.min(minimum.width, constrained.width));
      constrained.width = right - constrained.x;
    }
    if (direction.includes('n')) {
      constrained.y = clamp(bottom - constrained.height, bounds.top + margin, bottom - Math.min(minimum.height, constrained.height));
      constrained.height = bottom - constrained.y;
    }
    return constrain(constrained, bounds, minimum, margin);
  };
  scope.__lexiwebFloatingCardGeometry = { constrain, resize };
}

export function installFloatingCardController(): void {
  type State = { x: number; y: number; width: number; height: number };
  type Bounds = { left: number; top: number; width: number; height: number };
  type Geometry = {
    constrain(value: State, bounds: Bounds, minimum: { width: number; height: number }, margin: number): State;
    resize(start: State, dx: number, dy: number, direction: string, bounds: Bounds, minimum: { width: number; height: number }, margin: number): State;
  };
  type Options = {
    host: HTMLElement;
    root: ShadowRoot;
    header: HTMLElement;
    anchor: () => DOMRect;
    minimum?: { width: number; height: number };
    defaultWidth?: number;
    defaultHeight?: number;
    margin?: number;
    label?: string;
  };
  const scope = window as typeof window & {
    __lexiwebFloatingCardGeometry?: Geometry;
    __lexiwebCreateFloatingCardController?: (options: Options) => {
      constrain(): void;
      destroy(): void;
      getState(): State;
    };
  };
  const geometry = scope.__lexiwebFloatingCardGeometry;
  if (!geometry) return;
  scope.__lexiwebCreateFloatingCardController = (options: Options) => {
    const margin = options.margin ?? 10;
    const minimum = options.minimum ?? { width: 300, height: 240 };
    const viewportBounds = (): Bounds => {
      const viewport = window.visualViewport;
      return {
        left: viewport?.offsetLeft ?? 0,
        top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth,
        height: viewport?.height ?? window.innerHeight,
      };
    };
    const bounds = viewportBounds();
    const anchor = options.anchor();
    const width = Math.min(options.defaultWidth ?? 440, bounds.width - margin * 2);
    const height = Math.min(options.defaultHeight ?? 360, bounds.height - margin * 2);
    const preferredY = anchor.bottom + 8 + height <= bounds.top + bounds.height - margin
      ? anchor.bottom + 8
      : anchor.top - height - 8;
    let state = geometry.constrain({
      x: anchor.left + anchor.width / 2 - width / 2,
      y: preferredY,
      width,
      height,
    }, bounds, minimum, margin);
    let interaction: null | {
      kind: 'drag' | 'resize';
      pointerId: number;
      target: Element;
      startX: number;
      startY: number;
      startState: State;
      direction: string;
      previousUserSelect: string;
    } = null;
    let destroyed = false;
    const apply = () => {
      if (destroyed) return;
      options.host.style.left = `${state.x}px`;
      options.host.style.top = `${state.y}px`;
      options.host.style.width = `${state.width}px`;
      options.host.style.height = `${state.height}px`;
    };
    const constrain = () => { state = geometry.constrain(state, viewportBounds(), minimum, margin); apply(); };
    const stop = () => {
      if (!interaction) return;
      const current = interaction;
      interaction = null;
      document.documentElement.style.userSelect = current.previousUserSelect;
      options.host.classList.remove('lexiweb-moving', 'lexiweb-resizing');
      if ('hasPointerCapture' in current.target && (current.target as Element & { hasPointerCapture(id: number): boolean }).hasPointerCapture(current.pointerId)) {
        (current.target as Element & { releasePointerCapture(id: number): void }).releasePointerCapture(current.pointerId);
      }
    };
    const begin = (event: PointerEvent, kind: 'drag' | 'resize', direction = '') => {
      if (event.button !== 0 || interaction) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.currentTarget as Element & { setPointerCapture(id: number): void };
      target.setPointerCapture(event.pointerId);
      interaction = {
        kind, direction, pointerId: event.pointerId, target,
        startX: event.clientX, startY: event.clientY, startState: { ...state },
        previousUserSelect: document.documentElement.style.userSelect,
      };
      document.documentElement.style.userSelect = 'none';
      options.host.classList.add(kind === 'drag' ? 'lexiweb-moving' : 'lexiweb-resizing');
    };
    const move = (event: PointerEvent) => {
      if (!interaction || event.pointerId !== interaction.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const dx = event.clientX - interaction.startX;
      const dy = event.clientY - interaction.startY;
      state = interaction.kind === 'drag'
        ? geometry.constrain({ ...interaction.startState, x: interaction.startState.x + dx, y: interaction.startState.y + dy }, viewportBounds(), minimum, margin)
        : geometry.resize(interaction.startState, dx, dy, interaction.direction, viewportBounds(), minimum, margin);
      apply();
    };
    const finish = (event: PointerEvent) => {
      if (interaction && event.pointerId === interaction.pointerId) { event.preventDefault(); event.stopPropagation(); stop(); }
    };
    const style = document.createElement('style');
    style.dataset.lexiwebFloatingCard = 'true';
    style.textContent = `
      .lexiweb-drag-handle { flex:none;width:24px;height:24px;border:0!important;padding:0!important;display:grid;place-items:center;cursor:grab;touch-action:none;color:color-mix(in srgb,currentColor 55%,transparent); }
      .lexiweb-drag-handle::before { content:'⠿';font:700 16px/1 system-ui; }
      :host(.lexiweb-moving) .lexiweb-drag-handle, :host(.lexiweb-moving) header { cursor:grabbing!important; }
      header[data-lexiweb-drag-surface] { cursor:grab;touch-action:none; }
      header[data-lexiweb-drag-surface] :is(button,a,input,select,textarea) { cursor:pointer;touch-action:auto; }
      .lexiweb-resize-handle { position:absolute;z-index:5;box-sizing:border-box;touch-action:none; }
      .lexiweb-resize-n,.lexiweb-resize-s { left:12px;right:12px;height:8px;cursor:ns-resize; }
      .lexiweb-resize-n { top:-4px; }.lexiweb-resize-s { bottom:-4px; }
      .lexiweb-resize-e,.lexiweb-resize-w { top:12px;bottom:12px;width:8px;cursor:ew-resize; }
      .lexiweb-resize-e { right:-4px; }.lexiweb-resize-w { left:-4px; }
      .lexiweb-resize-ne,.lexiweb-resize-nw,.lexiweb-resize-se,.lexiweb-resize-sw { width:14px;height:14px; }
      .lexiweb-resize-ne { right:-3px;top:-3px;cursor:nesw-resize; }.lexiweb-resize-nw { left:-3px;top:-3px;cursor:nwse-resize; }
      .lexiweb-resize-se { right:1px;bottom:1px;cursor:nwse-resize; }.lexiweb-resize-sw { left:-3px;bottom:-3px;cursor:nesw-resize; }
      .lexiweb-resize-se::after { content:'';position:absolute;right:2px;bottom:2px;width:7px;height:7px;border-right:2px solid color-mix(in srgb,currentColor 45%,transparent);border-bottom:2px solid color-mix(in srgb,currentColor 45%,transparent); }
      .lexiweb-drag-handle:focus-visible,.lexiweb-resize-handle:focus-visible { outline:3px solid color-mix(in srgb,#609b7d 45%,transparent);outline-offset:1px; }
    `;
    options.root.append(style);
    options.header.dataset.lexiwebDragSurface = 'true';
    const dragHandle = document.createElement('span');
    dragHandle.className = 'lexiweb-drag-handle';
    dragHandle.tabIndex = 0;
    dragHandle.setAttribute('role', 'button');
    const label = options.label ?? 'floating card';
    dragHandle.setAttribute('aria-label', `Move ${label}`);
    options.header.insertBefore(dragHandle, options.header.firstChild);
    const keyboardMove = (event: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const step = event.shiftKey ? 1 : 10;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      state = geometry.constrain({ ...state, x: state.x + dx, y: state.y + dy }, viewportBounds(), minimum, margin);
      apply();
    };
    const headerPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (target.closest('button,a,input,select,textarea,[data-no-drag]')) return;
      begin(event, 'drag');
    };
    options.header.addEventListener('pointerdown', headerPointerDown);
    options.header.addEventListener('pointermove', move);
    options.header.addEventListener('pointerup', finish);
    options.header.addEventListener('pointercancel', finish);
    dragHandle.addEventListener('pointerdown', (event) => begin(event, 'drag'));
    dragHandle.addEventListener('pointermove', move);
    dragHandle.addEventListener('pointerup', finish);
    dragHandle.addEventListener('pointercancel', finish);
    dragHandle.addEventListener('keydown', keyboardMove);
    const handles: HTMLElement[] = [];
    for (const direction of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']) {
      const handle = document.createElement('span');
      handle.className = `lexiweb-resize-handle lexiweb-resize-${direction}`;
      handle.tabIndex = 0;
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-label', `Resize ${label} from ${direction}`);
      handle.addEventListener('pointerdown', (event) => begin(event, 'resize', direction));
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', finish);
      handle.addEventListener('pointercancel', finish);
      handle.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const step = event.shiftKey ? 1 : 10;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        state = geometry.resize(state, dx, dy, direction, viewportBounds(), minimum, margin);
        apply();
      });
      options.root.append(handle);
      handles.push(handle);
    }
    const viewport = window.visualViewport;
    window.addEventListener('resize', constrain);
    viewport?.addEventListener('resize', constrain);
    viewport?.addEventListener('scroll', constrain);
    apply();
    return {
      constrain,
      getState: () => ({ ...state }),
      destroy: () => {
        if (destroyed) return;
        stop();
        destroyed = true;
        window.removeEventListener('resize', constrain);
        viewport?.removeEventListener('resize', constrain);
        viewport?.removeEventListener('scroll', constrain);
        options.header.removeEventListener('pointerdown', headerPointerDown);
        options.header.removeEventListener('pointermove', move);
        options.header.removeEventListener('pointerup', finish);
        options.header.removeEventListener('pointercancel', finish);
        dragHandle.remove();
        handles.forEach((handle) => handle.remove());
        style.remove();
        delete options.header.dataset.lexiwebDragSurface;
      },
    };
  };
}
