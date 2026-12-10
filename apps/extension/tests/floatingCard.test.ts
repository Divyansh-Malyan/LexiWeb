import assert from 'node:assert/strict';
import test from 'node:test';

import { installFloatingCardGeometry } from '../utils/floatingCard.ts';

type State = { x: number; y: number; width: number; height: number };
type Bounds = { left: number; top: number; width: number; height: number };
type Geometry = {
  constrain(value: State, bounds: Bounds, minimum: { width: number; height: number }, margin: number): State;
  resize(start: State, dx: number, dy: number, direction: string, bounds: Bounds, minimum: { width: number; height: number }, margin: number): State;
};

const scope = globalThis as typeof globalThis & {
  window: Window & typeof globalThis;
  __lexiwebFloatingCardGeometry?: Geometry;
};
scope.window = globalThis as unknown as Window & typeof globalThis;
installFloatingCardGeometry();
const geometry = scope.__lexiwebFloatingCardGeometry as Geometry;
const bounds = { left: 0, top: 0, width: 1000, height: 800 };
const minimum = { width: 300, height: 240 };

test('constrains position and dimensions to the viewport', () => {
  assert.deepEqual(
    geometry.constrain({ x: -100, y: 900, width: 1200, height: 1000 }, bounds, minimum, 10),
    { x: 10, y: 10, width: 980, height: 780 }
  );
  assert.deepEqual(
    geometry.constrain({ x: 950, y: 760, width: 20, height: 20 }, bounds, minimum, 10),
    { x: 690, y: 550, width: 300, height: 240 }
  );
});

test('supports horizontal, vertical and diagonal resizing', () => {
  const start = { x: 200, y: 150, width: 440, height: 360 };
  assert.deepEqual(geometry.resize(start, 60, 0, 'e', bounds, minimum, 10), { ...start, width: 500 });
  assert.deepEqual(geometry.resize(start, 0, 50, 's', bounds, minimum, 10), { ...start, height: 410 });
  assert.deepEqual(geometry.resize(start, 60, 50, 'se', bounds, minimum, 10), { ...start, width: 500, height: 410 });
});

test('keeps opposite edges stable at minimum size and viewport boundaries', () => {
  const start = { x: 200, y: 150, width: 440, height: 360 };
  assert.deepEqual(
    geometry.resize(start, 300, 0, 'w', bounds, minimum, 10),
    { x: 340, y: 150, width: 300, height: 360 }
  );
  const expanded = geometry.resize(start, -500, -500, 'nw', bounds, minimum, 10);
  assert.equal(expanded.x, 10);
  assert.equal(expanded.y, 10);
  assert.equal(expanded.x + expanded.width, start.x + start.width);
  assert.equal(expanded.y + expanded.height, start.y + start.height);
});
