// @vitest-environment jsdom
//
// This file runs under jsdom; every other test file in this project stays
// on Vitest's default `node` environment (see eslint.config.js and Plan 1),
// so this docblock is the *only* thing that opts in — it must stay on the
// very first line.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FloorPlan, MAX_CANVAS_DIMENSION } from '../src/model.js';
import { Camera } from '../src/camera.js';
import { buildGrid, redraw, attachPointerEvents, GridDimensionError } from '../src/grid.js';

describe('buildGrid', () => {
  it('creates one persistent cell per grid position, with data-x/data-y', () => {
    const container = document.createElement('div');
    const handle = buildGrid(container, 3, 2, 20, 20);
    expect(container.children.length).toBe(6);
    expect(handle.cells[1][2].dataset.x).toBe('2');
    expect(handle.cells[1][2].dataset.y).toBe('1');
    expect(container.style.gridTemplateColumns).toBe('repeat(3, 20px)');
    expect(container.style.gridTemplateRows).toBe('repeat(2, 20px)');
  });

  it('rejects a grid over MAX_CANVAS_DIMENSION on either axis, before creating any DOM nodes', () => {
    const container = document.createElement('div');
    expect(() => buildGrid(container, MAX_CANVAS_DIMENSION + 1, 5, 20, 20)).toThrow(
      GridDimensionError,
    );
    expect(() => buildGrid(container, 5, MAX_CANVAS_DIMENSION + 1, 20, 20)).toThrow(
      GridDimensionError,
    );
    expect(container.children.length).toBe(0);
  });

  it('rebuilding clears the previous cells', () => {
    const container = document.createElement('div');
    buildGrid(container, 4, 4, 20, 20);
    expect(container.children.length).toBe(16);
    buildGrid(container, 2, 2, 20, 20);
    expect(container.children.length).toBe(4);
  });
});

describe('redraw', () => {
  it('paints wall/door/text characters and kind classes matching renderGrid', () => {
    const plan = new FloorPlan({ cols: 6, rows: 4 });
    plan.addRoom(0, 0, 4, 3);
    plan.toggleDoor(3, 1);
    const container = document.createElement('div');
    const handle = buildGrid(container, plan.cols, plan.rows, 20, 20);
    redraw(handle, plan);
    expect(handle.cells[0][0].textContent).toBe('┌');
    expect(handle.cells[0][0].className).toContain('k-wall');
    expect(handle.cells[1][3].textContent).toBe('#');
    expect(handle.cells[1][3].className).toContain('k-door');
    expect(handle.cells[1][1].textContent).toBe(''); // blank interior cell, not a literal space
  });

  it('only touches DOM nodes whose computed state actually changed', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.addRoom(0, 0, 4, 4);
    const container = document.createElement('div');
    const handle = buildGrid(container, plan.cols, plan.rows, 20, 20);
    redraw(handle, plan);

    const setter = vi.spyOn(Node.prototype, 'textContent', 'set');
    setter.mockClear();
    redraw(handle, plan); // nothing changed since the last redraw
    expect(setter).not.toHaveBeenCalled();

    plan.toggleDoor(0, 1); // exactly one cell's character changes
    setter.mockClear();
    redraw(handle, plan);
    expect(setter).toHaveBeenCalledTimes(1);
    setter.mockRestore();
  });

  it('applies and clears a selection highlight independently of content changes', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.addRoom(0, 0, 4, 4);
    const container = document.createElement('div');
    const handle = buildGrid(container, plan.cols, plan.rows, 20, 20);
    redraw(handle, plan, { selectionCells: new Set(['1,1']) });
    expect(handle.cells[1][1].className).toContain('selected');
    redraw(handle, plan, { selectionCells: new Set() });
    expect(handle.cells[1][1].className).not.toContain('selected');
  });

  it('applies a preview highlight the same way', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    const container = document.createElement('div');
    const handle = buildGrid(container, plan.cols, plan.rows, 20, 20);
    redraw(handle, plan, { previewCells: new Set(['2,2']) });
    expect(handle.cells[2][2].className).toContain('preview');
  });
});

describe('attachPointerEvents', () => {
  // Named `viewport` throughout, not `container` or `worldGrid` — this is
  // the untransformed element (app.js passes `#canvas-wrap`) that
  // getBoundingClientRect() must be read from. See the function's own
  // docblock and this plan's "Required corrections" #1: attaching to (or
  // reading the rect of) the CSS-transformed grid element itself would
  // double-apply the camera's offset. The cells still live directly inside
  // it for these tests — nesting depth doesn't affect event bubbling.
  let viewport;
  let editor;

  beforeEach(() => {
    viewport = document.createElement('div');
    document.body.appendChild(viewport);
    buildGrid(viewport, 5, 5, 20, 20);
    // jsdom does not implement real pointer capture; a plain stub is
    // enough since these tests only check that it gets *called*, not
    // that capture actually changes event routing (that's the manual
    // browser checklist's job).
    viewport.setPointerCapture = vi.fn();
    editor = {
      pointerDown: vi.fn(),
      pointerMove: vi.fn(),
      pointerUp: vi.fn(),
      pointerCancel: vi.fn(),
      deleteAt: vi.fn(),
      updatePendingPaste: vi.fn(),
      cancelPendingPaste: vi.fn(),
      pendingPaste: null,
    };
  });

  function fireOnCell(type, x, y, extra = {}) {
    const cell = viewport.querySelector(`[data-x="${x}"][data-y="${y}"]`);
    const event = new Event(type, { bubbles: true });
    Object.assign(
      event,
      { pointerId: 1, button: 0, clientX: x * 20 + 5, clientY: y * 20 + 5 },
      extra,
    );
    (extra.dispatchOn ?? cell).dispatchEvent(event);
  }

  function fireOn(el, type, extra) {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, extra);
    el.dispatchEvent(event);
  }

  it('resolves the initial cell from the target on pointerdown and captures the pointer', () => {
    const camera = { screenToCell: vi.fn() };
    attachPointerEvents(viewport, camera, editor, () => {});
    fireOnCell('pointerdown', 2, 3);
    expect(editor.pointerDown).toHaveBeenCalledWith(2, 3, { shiftKey: undefined });
    expect(viewport.setPointerCapture).toHaveBeenCalledWith(1);
    expect(camera.screenToCell).not.toHaveBeenCalled(); // initial hit-test uses the dataset, not the camera
  });

  it('resolves drag coordinates through camera.screenToCell against the viewport rect, not the event target', () => {
    viewport.getBoundingClientRect = () => ({ left: 10, top: 10 });
    const camera = { screenToCell: vi.fn(() => [7, 8]) };
    attachPointerEvents(viewport, camera, editor, () => {});
    fireOnCell('pointerdown', 0, 0);
    fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 55, clientY: 66 });
    expect(camera.screenToCell).toHaveBeenCalledWith(45, 56); // 55-10, 66-10
    expect(editor.pointerMove).toHaveBeenCalledWith(7, 8);
  });

  it('calls onChange after each resolved gesture step', () => {
    viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
    const camera = { screenToCell: vi.fn(() => [1, 1]) };
    const onChange = vi.fn();
    attachPointerEvents(viewport, camera, editor, onChange);
    fireOnCell('pointerdown', 0, 0);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('routes pointercancel to editor.pointerCancel', () => {
    viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
    const camera = { screenToCell: vi.fn(() => [0, 0]) };
    attachPointerEvents(viewport, camera, editor, () => {});
    fireOnCell('pointerdown', 0, 0);
    fireOn(viewport, 'pointercancel', { pointerId: 1 });
    expect(editor.pointerCancel).toHaveBeenCalled();
  });

  it('ignores events from a pointer id other than the one currently active', () => {
    viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
    const camera = { screenToCell: vi.fn(() => [9, 9]) };
    attachPointerEvents(viewport, camera, editor, () => {});
    fireOnCell('pointerdown', 0, 0); // active pointerId 1
    fireOn(viewport, 'pointermove', { pointerId: 2, clientX: 0, clientY: 0 });
    expect(editor.pointerMove).not.toHaveBeenCalled();
  });

  describe('coordinate contract with a real Camera (regression test for the offset double-subtraction bug)', () => {
    it('a pointermove resolves to the exact target cell through worldToScreen/screenToCell round-tripping', () => {
      // Required correction #1: attachPointerEvents must key coordinate
      // math off the *viewport's* rect. This test proves the arithmetic
      // is self-consistent at a non-identity offset/zoom (as camera.fit()
      // would produce) — it would fail if the rect used ever included the
      // camera's own transform (the exact bug that was found).
      const camera = new Camera({ cellW: 20, cellH: 20, offsetX: 37, offsetY: -13, zoom: 1.5 });
      viewport.getBoundingClientRect = () => ({ left: 100, top: 50 });
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOnCell('pointerdown', 0, 0); // any cell — just starts the edit gesture

      const [targetX, targetY] = [6, 4];
      // The pixel center of the target cell, in viewport-relative screen
      // space, via the same math the app itself uses to place cells.
      const [screenX, screenY] = camera.worldToScreen(targetX + 0.5, targetY + 0.5);
      fireOn(viewport, 'pointermove', {
        pointerId: 1,
        clientX: 100 + screenX,
        clientY: 50 + screenY,
      });
      expect(editor.pointerMove).toHaveBeenCalledWith(targetX, targetY);
    });
  });

  describe('gesture arbitration: pan vs edit, one active pointer at a time', () => {
    it('the middle button pans via camera.pan() and never touches the editor', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 10, clientY: 10 });
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 15, clientY: 20 });
      expect(camera.pan).toHaveBeenCalledWith(5, 10);
      expect(editor.pointerDown).not.toHaveBeenCalled();
      expect(editor.pointerMove).not.toHaveBeenCalled();
    });

    it('left button + the pan modifier active pans instead of editing', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {}, { isPanModifierActive: () => true });
      fireOnCell('pointerdown', 2, 2);
      expect(editor.pointerDown).not.toHaveBeenCalled();
      expect(viewport.setPointerCapture).toHaveBeenCalledWith(1);
    });

    it('a plain left click on a cell edits when the pan modifier is inactive', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {}, { isPanModifierActive: () => false });
      fireOnCell('pointerdown', 2, 2);
      expect(editor.pointerDown).toHaveBeenCalledWith(2, 2, { shiftKey: undefined });
      expect(camera.pan).not.toHaveBeenCalled();
    });

    it('a second pointerdown is ignored while a gesture is already active', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [0, 0]) };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOnCell('pointerdown', 0, 0);
      fireOn(viewport, 'pointerdown', { pointerId: 2, button: 0, clientX: 999, clientY: 999 });
      expect(editor.pointerDown).toHaveBeenCalledTimes(1);
    });

    it('lostpointercapture cancels an active edit gesture, same as pointercancel', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOnCell('pointerdown', 1, 1);
      fireOn(viewport, 'lostpointercapture', { pointerId: 1 });
      expect(editor.pointerCancel).toHaveBeenCalled();
    });

    it('lostpointercapture during a pan does not touch the editor', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 0, clientY: 0 });
      fireOn(viewport, 'lostpointercapture', { pointerId: 1 });
      expect(editor.pointerCancel).not.toHaveBeenCalled();
    });
  });

  describe('middle-click deletes whatever is under the cursor', () => {
    it('a middle-button press-and-release with no movement calls editor.deleteAt at that cell', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [3, 4]) };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 10, clientY: 10 });
      fireOn(viewport, 'pointerup', { pointerId: 1, clientX: 10, clientY: 10 });
      expect(editor.deleteAt).toHaveBeenCalledWith(3, 4);
    });

    it('calls onChange after a middle-click delete', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [0, 0]) };
      const onChange = vi.fn();
      attachPointerEvents(viewport, camera, editor, onChange);
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 10, clientY: 10 });
      onChange.mockClear();
      fireOn(viewport, 'pointerup', { pointerId: 1, clientX: 10, clientY: 10 });
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('a middle-button drag past the threshold pans and does not delete on release', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [0, 0]) };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 10, clientY: 10 });
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 30, clientY: 10 }); // 20px, past the 5px threshold
      expect(camera.pan).toHaveBeenCalled();
      fireOn(viewport, 'pointerup', { pointerId: 1, clientX: 30, clientY: 10 });
      expect(editor.deleteAt).not.toHaveBeenCalled();
    });

    it('a movement below the threshold still counts as a click and deletes', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [1, 1]) };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointerdown', { pointerId: 1, button: 1, clientX: 10, clientY: 10 });
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 12, clientY: 10 }); // 2px, below threshold
      fireOn(viewport, 'pointerup', { pointerId: 1, clientX: 12, clientY: 10 });
      expect(editor.deleteAt).toHaveBeenCalledWith(1, 1);
    });

    it('left button + pan modifier does not delete on a plain click, only real middle-clicks do', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [0, 0]) };
      attachPointerEvents(viewport, camera, editor, () => {}, { isPanModifierActive: () => true });
      fireOnCell('pointerdown', 2, 2);
      fireOn(viewport, 'pointerup', { pointerId: 1, clientX: 45, clientY: 45 });
      expect(editor.deleteAt).not.toHaveBeenCalled();
    });
  });

  describe('paste-preview hover tracking and right-click cancel', () => {
    it('a plain hover with no button held does nothing when no paste is pending (unchanged behavior)', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [3, 4]) };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 10, clientY: 10 });
      expect(editor.updatePendingPaste).not.toHaveBeenCalled();
      expect(editor.pointerMove).not.toHaveBeenCalled();
    });

    it('a plain hover updates the pending paste anchor when one is pending, without starting any gesture', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [3, 4]) };
      editor.pendingPaste = { payload: {}, anchor: null };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 10, clientY: 10 });
      expect(editor.updatePendingPaste).toHaveBeenCalledWith(3, 4);
      expect(editor.pointerMove).not.toHaveBeenCalled();
    });

    it('calls onChange after updating a pending-paste hover', () => {
      viewport.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const camera = { pan: vi.fn(), screenToCell: vi.fn(() => [0, 0]) };
      editor.pendingPaste = { payload: {}, anchor: null };
      const onChange = vi.fn();
      attachPointerEvents(viewport, camera, editor, onChange);
      fireOn(viewport, 'pointermove', { pointerId: 1, clientX: 5, clientY: 5 });
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('right-click cancels a pending paste and suppresses the native context menu', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      editor.pendingPaste = { payload: {}, anchor: [1, 1] };
      attachPointerEvents(viewport, camera, editor, () => {});
      const event = new Event('contextmenu', { bubbles: true, cancelable: true });
      viewport.dispatchEvent(event);
      expect(editor.cancelPendingPaste).toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    });

    it('right-click does nothing when no paste is pending — the native menu is left alone', () => {
      const camera = { pan: vi.fn(), screenToCell: vi.fn() };
      editor.pendingPaste = null;
      attachPointerEvents(viewport, camera, editor, () => {});
      const event = new Event('contextmenu', { bubbles: true, cancelable: true });
      viewport.dispatchEvent(event);
      expect(editor.cancelPendingPaste).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it('a left-button pointerdown passes shiftKey through to editor.pointerDown', () => {
      const camera = { screenToCell: vi.fn() };
      attachPointerEvents(viewport, camera, editor, () => {});
      fireOnCell('pointerdown', 2, 2, { shiftKey: true });
      expect(editor.pointerDown).toHaveBeenCalledWith(2, 2, { shiftKey: true });
    });
  });
});

describe('redraw: transition overlay', () => {
  it('adds a transition-area class without changing the underlying char/kind', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.addTransition(1, 1, 2, 2, 'other');
    const container = document.createElement('div');
    const handle = buildGrid(container, 5, 5, 20, 20);
    redraw(handle, plan);
    const cell = handle.cells[1][1];
    expect(cell.className).toContain('transition-area');
    expect(cell.className).toContain('k-empty'); // underlying glyph/kind untouched
  });

  it('a cell outside every transition has no transition-area class', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.addTransition(1, 1, 1, 1, 'other');
    const container = document.createElement('div');
    const handle = buildGrid(container, 5, 5, 20, 20);
    redraw(handle, plan);
    expect(handle.cells[3][3].className).not.toContain('transition-area');
  });

  it('a wall cell inside a transition keeps its wall glyph and kind, plus the overlay class', () => {
    const plan = new FloorPlan({ cols: 6, rows: 6 });
    plan.addRoom(0, 0, 4, 4);
    plan.addTransition(0, 0, 4, 4, 'other'); // covers the whole room, including its walls
    const container = document.createElement('div');
    const handle = buildGrid(container, 6, 6, 20, 20);
    redraw(handle, plan);
    const cell = handle.cells[0][0]; // the room's top-left corner
    expect(cell.className).toContain('k-wall');
    expect(cell.className).toContain('transition-area');
    expect(cell.textContent).toBe('┌');
  });

  it('re-redrawing after removing a transition clears the overlay class', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    const spot = plan.addTransition(1, 1, 1, 1, 'other');
    const container = document.createElement('div');
    const handle = buildGrid(container, 5, 5, 20, 20);
    redraw(handle, plan);
    expect(handle.cells[1][1].className).toContain('transition-area');
    plan.deleteTransition(spot.id);
    redraw(handle, plan);
    expect(handle.cells[1][1].className).not.toContain('transition-area');
  });
});

describe('redraw: a transition label renders through the normal renderGrid() pipeline', () => {
  it('a labeled transition’s text and the transition-area tint both show, together', () => {
    const plan = new FloorPlan({ cols: 7, rows: 5 });
    plan.addTransition(1, 1, 5, 3, 'other', 'hi');
    const container = document.createElement('div');
    const handle = buildGrid(container, 7, 5, 20, 20);
    redraw(handle, plan);
    // Same centering math as render.test.js's equivalent renderGrid() case.
    const cell = handle.cells[2][2];
    expect(cell.textContent).toBe('h');
    expect(cell.className).toContain('k-text');
    expect(cell.className).toContain('transition-area');
  });
});

describe('redraw: painted cells', () => {
  it('a painted cell shows its glyph with the k-paint class', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.setPaint(2, 2, '~');
    const container = document.createElement('div');
    const handle = buildGrid(container, 5, 5, 20, 20);
    redraw(handle, plan);
    const cell = handle.cells[2][2];
    expect(cell.textContent).toBe('~');
    expect(cell.className).toContain('k-paint');
  });

  it('re-redrawing after erasing a paint reverts the cell to its underlying kind', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.setPaint(2, 2, '~');
    const container = document.createElement('div');
    const handle = buildGrid(container, 5, 5, 20, 20);
    redraw(handle, plan);
    expect(handle.cells[2][2].className).toContain('k-paint');
    plan.setPaint(2, 2, null);
    redraw(handle, plan);
    expect(handle.cells[2][2].className).not.toContain('k-paint');
    expect(handle.cells[2][2].className).toContain('k-empty');
  });
});
