/**
 * The DOM grid: a persistent `<div class="cell">` per position, an
 * incremental redraw that only touches nodes whose computed state actually
 * changed, and delegated Pointer Events with pointer capture. Ports the
 * design doc's "Grid & rendering" section — this is the module that
 * enforces MAX_CANVAS_DIMENSION, since it is the one creating DOM nodes
 * proportional to cols*rows.
 */

import { renderGrid } from './render.js';
import { MAX_CANVAS_DIMENSION, codePoints } from './model.js';

export class GridDimensionError extends Error {}

const KIND_CLASS = { empty: 'k-empty', wall: 'k-wall', door: 'k-door', text: 'k-text' };

/** Tear down and rebuild the grid's DOM. Call this only when `cols`/`rows`
 * change (map load, canvas resize, switching maps) — never on every
 * redraw, per the design doc's "no DOM-rebuild-on-every-change" rule. */
export function buildGrid(container, cols, rows, cellW, cellH) {
  if (cols > MAX_CANVAS_DIMENSION || rows > MAX_CANVAS_DIMENSION) {
    throw new GridDimensionError(
      `Grid ${cols}x${rows} exceeds the ${MAX_CANVAS_DIMENSION}x${MAX_CANVAS_DIMENSION} cap.`,
    );
  }
  container.textContent = '';
  container.style.gridTemplateColumns = `repeat(${cols}, ${cellW}px)`;
  container.style.gridTemplateRows = `repeat(${rows}, ${cellH}px)`;
  const cells = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < cols; x++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.x = String(x);
      cell.dataset.y = String(y);
      container.appendChild(cell);
      row.push(cell);
    }
    cells.push(row);
  }
  return { container, cols, rows, cells, prevState: null };
}

/** Every cell covered by any transition on the plan — an editor-only
 * overlay, computed fresh on every redraw directly from plan.transitions.
 * Deliberately never touches render.js/renderGrid(): transitions are
 * metadata, not drawn map content, and must never change ASCII/Markdown
 * export output. A cell can legitimately be both, e.g., a wall cell *and*
 * part of a transition's area — a single "kind" per cell can't represent
 * that, which is exactly why this is a separate, additive CSS class
 * rather than a new render.js KIND. */
function transitionOverlayCells(plan) {
  const cells = new Set();
  for (const spot of plan.transitions) {
    for (let y = spot.y; y <= spot.bottom; y++) {
      for (let x = spot.x; x <= spot.right; x++) cells.add(`${x},${y}`);
    }
  }
  return cells;
}

/** Centered label text for each transition with a non-empty label,
 * scoped to its own rect — an editor-only DOM overlay exactly like
 * transitionOverlayCells's highlight above, computed fresh from
 * plan.transitions and never touching render.js/renderGrid(). Mirrors
 * render.js's labelLayout() (room-label centering), kept separate on
 * purpose: baking this into renderGrid() would leak transition
 * metadata into ASCII/Markdown export, which Task 3's regression test
 * explicitly locks out. Only ever shown over an otherwise-blank cell —
 * never overwrites a wall/door/room-label/note character already
 * drawn there, same convention render.js's placeText() uses (checked
 * where this is consumed, in redraw(), since renderGrid()'s own output
 * is the only thing that knows what's "already drawn there"). */
function transitionLabelChars(plan) {
  const chars = new Map();
  for (const spot of plan.transitions) {
    if (!spot.label) continue;
    const lines = spot.label.split('\n').slice(0, spot.h);
    const startY = spot.y + Math.max(0, Math.floor((spot.h - lines.length) / 2));
    lines.forEach((line, index) => {
      const cps = codePoints(line).slice(0, spot.w);
      const startX = spot.x + Math.max(0, Math.floor((spot.w - cps.length) / 2));
      cps.forEach((char, dx) => {
        if (char === ' ') return;
        chars.set(`${startX + dx},${startY + index}`, char);
      });
    });
  }
  return chars;
}

/** Recompute the rendered grid and update only the cells whose character,
 * kind, selected, or preview state actually changed since the last call.
 * `selectionCells`/`previewCells` are Sets of `"x,y"` keys (see editor.js's
 * `selectionCells()`/`previewCells()`). */
export function redraw(
  handle,
  plan,
  { selectionCells = new Set(), previewCells = new Set() } = {},
) {
  const grid = renderGrid(plan);
  const transitionCells = transitionOverlayCells(plan);
  const transitionLabels = transitionLabelChars(plan);
  if (handle.prevState === null) {
    handle.prevState = Array.from({ length: handle.rows }, () => new Array(handle.cols).fill(null));
  }
  for (let y = 0; y < handle.rows; y++) {
    for (let x = 0; x < handle.cols; x++) {
      const [char, kind] = grid[y][x];
      const key = `${x},${y}`;
      // A transition's label glyph only ever fills an otherwise-blank
      // cell — never overwrites a wall/door/room-label/note character
      // renderGrid() already placed there, matching render.js's own
      // placeText() convention. `next.char` below is what's actually
      // *displayed*, not necessarily plan/render.js's own output.
      const labelChar = char === ' ' ? transitionLabels.get(key) : undefined;
      const next = {
        char: labelChar ?? char,
        kind,
        selected: selectionCells.has(key),
        preview: previewCells.has(key),
        transitionArea: transitionCells.has(key),
        transitionLabel: labelChar !== undefined,
      };
      const prev = handle.prevState[y][x];
      if (
        prev !== null &&
        prev.char === next.char &&
        prev.kind === next.kind &&
        prev.selected === next.selected &&
        prev.preview === next.preview &&
        prev.transitionArea === next.transitionArea &&
        prev.transitionLabel === next.transitionLabel
      ) {
        continue;
      }
      const cell = handle.cells[y][x];
      cell.textContent = next.char === ' ' ? '' : next.char;
      cell.className = [
        'cell',
        KIND_CLASS[kind],
        next.selected ? 'selected' : null,
        next.preview ? 'preview' : null,
        next.transitionArea ? 'transition-area' : null,
        next.transitionLabel ? 'transition-label' : null,
      ]
        .filter(Boolean)
        .join(' ');
      handle.prevState[y][x] = next;
    }
  }
}

/** One delegated pointerdown/pointermove/pointerup/pointercancel/
 * lostpointercapture listener set on `viewport` — the *untransformed*
 * viewport element (e.g. `#canvas-wrap`), never the CSS-transformed grid
 * element itself. This distinction matters: `camera.screenToCell()`
 * expects coordinates relative to the viewport's own top-left corner
 * (matching `camera.py`'s `mouse_to_cell`, which subtracts
 * `viewport.x`/`.y`). If this were attached to the transformed grid
 * element instead, that element's own `getBoundingClientRect()` already
 * bakes in the camera's current offset/zoom (the browser computes the
 * bounding rect *after* applying the CSS transform) — so subtracting that
 * rect's `.left`/`.top` and then calling `camera.screenToCell()`, which
 * subtracts `offsetX`/`offsetY` again, double-applies the offset. After
 * the very first `camera.fit()` (any non-zero offset), even a
 * perfectly still pointer resolves to the wrong cell. Fixed by keying all
 * coordinate math off the viewport's rect, which never moves under a pan
 * or zoom.
 *
 * This function is also the single arbiter between panning and editing —
 * two independent pointer state machines on nested elements (one on the
 * grid, one on the viewport) can each grab pointer capture and leave the
 * other stuck mid-gesture. Exactly one gesture is active at a time,
 * decided on `pointerdown`:
 *   - middle button, or left button while `isPanModifierActive()` is true
 *     (Space held) → pan: calls `camera.pan()` directly, no `editor`
 *     involvement.
 *   - plain left button on a `.cell` → edit: delegates to
 *     `editor.pointerDown`/`pointerMove`/`pointerUp`/`pointerCancel`, using
 *     the target cell's `data-x`/`data-y` for the initial hit (not the
 *     camera — the grid's DOM already knows which cell was clicked) and
 *     `camera.screenToCell()` for every subsequent point on the drag.
 *   - anything else (a second pointer while one is already active, a
 *     button we don't handle) → ignored.
 * `pointerup`, `pointercancel`, and `lostpointercapture` (capture lost
 * without an explicit up/cancel, e.g. an OS-level gesture interrupting a
 * touch drag) all end the active gesture through the same path, so
 * neither a stuck pan nor a stuck editor drag can survive an abnormal
 * end. `onChange` runs after every resolved step so the caller can
 * redraw. */
export function attachPointerEvents(
  viewport,
  camera,
  editor,
  onChange,
  { isPanModifierActive = () => false } = {},
) {
  let active = null; // { kind: 'pan' | 'edit', pointerId, anchor? }

  function cellFromClient(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    return camera.screenToCell(clientX - rect.left, clientY - rect.top);
  }

  viewport.addEventListener('pointerdown', (event) => {
    if (active !== null) return; // one gesture at a time
    if (event.button === 1 || (event.button === 0 && isPanModifierActive())) {
      active = { kind: 'pan', pointerId: event.pointerId, anchor: [event.clientX, event.clientY] };
      viewport.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    const cellEl = event.target.closest ? event.target.closest('.cell') : null;
    if (cellEl === null || cellEl === undefined) return;
    active = { kind: 'edit', pointerId: event.pointerId };
    viewport.setPointerCapture(event.pointerId);
    editor.pointerDown(Number(cellEl.dataset.x), Number(cellEl.dataset.y));
    onChange();
  });

  viewport.addEventListener('pointermove', (event) => {
    if (active === null || event.pointerId !== active.pointerId) return;
    if (active.kind === 'pan') {
      camera.pan(event.clientX - active.anchor[0], event.clientY - active.anchor[1]);
      active.anchor = [event.clientX, event.clientY];
      onChange();
      return;
    }
    const [x, y] = cellFromClient(event.clientX, event.clientY);
    editor.pointerMove(x, y);
    onChange();
  });

  viewport.addEventListener('pointerup', (event) => {
    if (active === null || event.pointerId !== active.pointerId) return;
    const kind = active.kind;
    active = null;
    if (kind !== 'edit') return;
    const [x, y] = cellFromClient(event.clientX, event.clientY);
    editor.pointerUp(x, y);
    onChange();
  });

  function cancelActive(event) {
    if (active === null || event.pointerId !== active.pointerId) return;
    const kind = active.kind;
    active = null;
    if (kind !== 'edit') return;
    editor.pointerCancel();
    onChange();
  }
  viewport.addEventListener('pointercancel', cancelActive);
  viewport.addEventListener('lostpointercapture', cancelActive);
}
