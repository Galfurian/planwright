/**
 * The DOM grid: a persistent `<div class="cell">` per position, an
 * incremental redraw that only touches nodes whose computed state actually
 * changed, and delegated Pointer Events with pointer capture. Ports the
 * design doc's "Grid & rendering" section — this is the module that
 * enforces MAX_CANVAS_DIMENSION, since it is the one creating DOM nodes
 * proportional to cols*rows.
 */

import { renderGrid } from './render.js';
import { MAX_CANVAS_DIMENSION } from './model.js';

export class GridDimensionError extends Error {}

const KIND_CLASS = {
  empty: 'k-empty',
  wall: 'k-wall',
  door: 'k-door',
  text: 'k-text',
  location: 'k-location',
  paint: 'k-paint',
};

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
 * background-tint overlay, computed fresh on every redraw directly from
 * plan.transitions. A transition's *label text*, unlike this highlight,
 * is baked directly into render.js's renderGrid() (so it shows up in
 * ASCII/Markdown export too) — this overlay only ever adds the
 * `transition-area` tint class on top of whatever renderGrid() already
 * drew there (text, wall, or blank). A cell can legitimately be both,
 * e.g. a wall cell *and* part of a transition's area — a single "kind"
 * per cell can't represent that, which is exactly why this is a
 * separate, additive CSS class rather than a new render.js KIND. */
function transitionOverlayCells(plan) {
  const cells = new Set();
  for (const spot of plan.transitions) {
    for (let y = spot.y; y <= spot.bottom; y++) {
      for (let x = spot.x; x <= spot.right; x++) cells.add(`${x},${y}`);
    }
  }
  return cells;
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
  if (handle.prevState === null) {
    handle.prevState = Array.from({ length: handle.rows }, () => new Array(handle.cols).fill(null));
  }
  for (let y = 0; y < handle.rows; y++) {
    for (let x = 0; x < handle.cols; x++) {
      const [char, kind] = grid[y][x];
      const key = `${x},${y}`;
      const next = {
        char,
        kind,
        selected: selectionCells.has(key),
        preview: previewCells.has(key),
        transitionArea: transitionCells.has(key),
      };
      const prev = handle.prevState[y][x];
      if (
        prev !== null &&
        prev.char === next.char &&
        prev.kind === next.kind &&
        prev.selected === next.selected &&
        prev.preview === next.preview &&
        prev.transitionArea === next.transitionArea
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
 * redraw.
 *
 * The middle button doubles as delete-on-click: it still starts a
 * `'pan'` gesture like always (so a middle-button *drag* pans exactly as
 * before), but tracks whether it actually moved past PAN_CLICK_THRESHOLD
 * pixels, the same click-vs-drag distinction overmap-view.js uses for
 * its own cards. A middle-button press that ends without moving deletes
 * whatever's under the cursor (editor.deleteAt) instead of panning by
 * (approximately) zero pixels — this is a no-op today, but is the only
 * way a middle click could otherwise be observed at all. Left-button
 * panning (the Space-modifier case) never triggers this: the gesture
 * still records which button started it, and only a real button-1 press
 * qualifies at pointerup. */
export function attachPointerEvents(
  viewport,
  camera,
  editor,
  onChange,
  { isPanModifierActive = () => false } = {},
) {
  const PAN_CLICK_THRESHOLD = 5;
  let active = null; // { kind: 'pan' | 'edit', pointerId, button?, origin?, anchor?, dragged? }

  function cellFromClient(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    return camera.screenToCell(clientX - rect.left, clientY - rect.top);
  }

  viewport.addEventListener('pointerdown', (event) => {
    if (active !== null) return; // one gesture at a time
    if (event.button === 1 || (event.button === 0 && isPanModifierActive())) {
      active = {
        kind: 'pan',
        pointerId: event.pointerId,
        button: event.button,
        origin: [event.clientX, event.clientY],
        anchor: [event.clientX, event.clientY],
        dragged: false,
      };
      viewport.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    const cellEl = event.target.closest ? event.target.closest('.cell') : null;
    if (cellEl === null || cellEl === undefined) return;
    active = { kind: 'edit', pointerId: event.pointerId };
    viewport.setPointerCapture(event.pointerId);
    editor.pointerDown(Number(cellEl.dataset.x), Number(cellEl.dataset.y), {
      shiftKey: event.shiftKey,
    });
    onChange();
  });

  viewport.addEventListener('pointermove', (event) => {
    if (active === null && editor.pendingPaste !== null) {
      const [x, y] = cellFromClient(event.clientX, event.clientY);
      editor.updatePendingPaste(x, y);
      onChange();
      return;
    }
    if (active === null || event.pointerId !== active.pointerId) return;
    if (active.kind === 'pan') {
      if (!active.dragged) {
        const [ox, oy] = active.origin;
        if (Math.hypot(event.clientX - ox, event.clientY - oy) >= PAN_CLICK_THRESHOLD) {
          active.dragged = true;
        }
      }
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
    const finished = active;
    active = null;
    if (finished.kind === 'pan') {
      if (finished.button === 1 && !finished.dragged) {
        const [x, y] = cellFromClient(event.clientX, event.clientY);
        editor.deleteAt(x, y);
        onChange();
      }
      return;
    }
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

  viewport.addEventListener('contextmenu', (event) => {
    if (editor.pendingPaste === null) return;
    event.preventDefault();
    editor.cancelPendingPaste();
    onChange();
  });
}
