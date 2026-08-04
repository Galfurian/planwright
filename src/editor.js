/**
 * Pure gesture/mode/selection/undo/field-editing state machine for the
 * browser editor. Ports the interaction semantics of
 * src/planwright/editor/{mouse,actions,panel,theme}.py — but only the v1
 * slice (see the web migration design doc's V1 scope and the "Deviations"
 * section of this plan): rooms, wall segments, text notes, door toggling.
 * No DOM, no `window` — receives already-resolved cell coordinates from
 * grid.js, never a raw pointer event.
 */

import {
  Project,
  MIN_ROOM_SIZE,
  MAX_CANVAS_DIMENSION,
  splitLabel,
  joinLabel,
  transitionTargetStatus,
} from './model.js';
import { UndoHistory } from './history.js';
import { LOCATION_PALETTES } from './paint-palette.js';
import { rasterLineCells } from './measurements.js';

export const MODE_SELECT = 'SELECT';
export const MODE_ROOM = 'ROOM';
export const MODE_WALL = 'WALL';
export const MODE_DOOR = 'DOOR';
export const MODE_TEXT = 'TEXT';
export const MODE_LOCATION = 'LOCATION';
export const MODE_MEASURE = 'MEASURE';
export const MODE_TRANSITION = 'TRANSITION';
export const MODE_PAINT = 'PAINT';
export const MODE_MULTISELECT = 'MULTISELECT';
export const MODES = [
  MODE_SELECT,
  MODE_ROOM,
  MODE_WALL,
  MODE_DOOR,
  MODE_TEXT,
  MODE_LOCATION,
  MODE_MEASURE,
  MODE_TRANSITION,
  MODE_PAINT,
  MODE_MULTISELECT,
];

export const DEFAULT_PAINT_CHAR = '#';
export const DEFAULT_DRAW_STYLE = 'single';
export const DEFAULT_LOCATION_SYMBOL = '@';
export const DEFAULT_LOCATION_LABEL = '';
export const DEFAULT_LOCATION_LABEL_POSITION = 'above';

// Zones are metadata-only in the current UI. Everything else here can be
// selected and moved as a first-class map object.
const SELECTABLE_KINDS = ['location', 'note', 'transition', 'room', 'segment'];

const NEW_NOTE_TEXT = 'TEXT';

/** Normalize two drag corners into [x1, y1, x2, y2] with x1<=x2, y1<=y2.
 * Ports theme.py's span_corners. */
export function spanCorners(start, end) {
  const [x1, x2] = [start[0], end[0]].sort((a, b) => a - b);
  const [y1, y2] = [start[1], end[1]].sort((a, b) => a - b);
  return [x1, y1, x2, y2];
}

/** Snap a drag endpoint to whichever axis moved further. Ports theme.py's
 * orthogonal_endpoint. */
export function orthogonalEndpoint(start, end) {
  const [x1, y1] = start;
  const [x2, y2] = end;
  if (Math.abs(x2 - x1) >= Math.abs(y2 - y1)) return [x2, y1];
  return [x1, y2];
}

function dedupeObjectPairs(pairs) {
  const seen = new Set();
  const out = [];
  for (const pair of pairs) {
    const key = `${pair[0]}:${pair[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pair);
  }
  return out;
}

function dedupeKeys(keys) {
  return Array.from(new Set(keys));
}

/** The cells a pending-paste "shadow" highlights, offset to (anchorX,
 * anchorY) — a live preview shown before the paste is actually
 * committed, so it deliberately trades a little precision for
 * simplicity: room/segment/zone/transition entries highlight their
 * real w×h/x1..x2,y1..y2 footprint, but note/location entries (whose
 * true extent depends on wrapped text or a variable-position label)
 * are approximated as a single anchor cell. The *committed* paste
 * (pasteSelection, in model.js) always creates the real, fully correct
 * object regardless of this approximation — only the live highlight
 * shown before that click is simplified. */
function pastePreviewCells(payload, anchorX, anchorY) {
  const cells = new Set();
  for (const entry of payload.objects) {
    const [x1, y1, x2, y2] = entryPasteBounds(entry);
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) cells.add(`${anchorX + x},${anchorY + y}`);
    }
  }
  for (const paintEntry of payload.paint) {
    cells.add(`${anchorX + paintEntry.x},${anchorY + paintEntry.y}`);
  }
  return cells;
}

function entryPasteBounds(entry) {
  if (entry.kind === 'segment') return [entry.x, entry.y, entry.x2, entry.y2];
  if (entry.kind === 'room' || entry.kind === 'zone' || entry.kind === 'transition') {
    return [entry.x, entry.y, entry.x + entry.w - 1, entry.y + entry.h - 1];
  }
  return [entry.x, entry.y, entry.x, entry.y];
}

const FIELD_SPECS = {
  room: {
    fields: [
      { name: 'id', control: 'input' },
      { name: 'name', control: 'textarea' },
      { name: 'description', control: 'textarea' },
      {
        name: 'style',
        label: 'Line style',
        control: 'select',
        options: [
          { value: 'single', label: 'Single line' },
          { value: 'double', label: 'Double line' },
        ],
      },
    ],
    load(plan, objId) {
      const room = plan.getRoom(objId);
      if (room === null) return null;
      const [ident, name] = splitLabel(room.label);
      return { id: ident, name, description: room.description, style: room.style };
    },
    apply(plan, objId, values) {
      plan.setRoomLabel(objId, joinLabel(values.id, values.name));
      plan.setRoomDescription(objId, values.description);
      plan.setRoomStyle(objId, values.style);
    },
  },
  note: {
    fields: [{ name: 'text', control: 'textarea' }],
    load(plan, objId) {
      const note = plan.getNote(objId);
      return note === null ? null : { text: note.text };
    },
    apply(plan, objId, values) {
      plan.setNoteText(objId, values.text);
    },
  },
  location: {
    fields: [
      { name: 'label', control: 'textarea' },
      { name: 'description', control: 'textarea' },
      {
        name: 'labelPosition',
        label: 'Label position',
        control: 'select',
        options: [
          { value: 'above', label: 'Above marker' },
          { value: 'below', label: 'Below marker' },
        ],
      },
      {
        name: 'symbol',
        label: 'Marker symbol',
        control: 'symbol-palette',
        palettes: LOCATION_PALETTES,
      },
    ],
    load(plan, objId) {
      const location = plan.getLocation(objId);
      return location === null
        ? null
        : {
            label: location.label,
            description: location.description,
            symbol: location.symbol,
            labelPosition: location.labelPosition,
          };
    },
    apply(plan, objId, values) {
      plan.setLocation(objId, values);
    },
  },
  transition: {
    fields: [
      { name: 'target', control: 'select' },
      { name: 'label', control: 'textarea' },
    ],
    load(plan, objId) {
      const spot = plan.getTransition(objId);
      return spot === null ? null : { target: spot.target, label: spot.label };
    },
    apply(plan, objId, values) {
      plan.setTransitionLink(objId, values.target, values.label);
    },
  },
};

/** The field-editing spec for a selection kind, or null if that kind has
 * no editable fields (segments, per the interaction matrix). */
export function fieldSpecFor(kind) {
  return FIELD_SPECS[kind] ?? null;
}

export class Editor {
  constructor(project, { historyLimit = 200 } = {}) {
    this.project = project;
    this.history = new UndoHistory(historyLimit);
    this.mode = MODE_SELECT;
    this.selection = null;
    this.drag = null;
    this.measurement = null;
    this._fieldSessionOpen = false;
    this._fieldSnapshot = null;
    this.lastOutcome = '';
    this.pendingFocusField = null;
    this.paintChar = DEFAULT_PAINT_CHAR;
    this.drawStyle = DEFAULT_DRAW_STYLE;
    this.multiSelectFilter = {
      room: true,
      segment: true,
      note: true,
      transition: true,
      location: true,
      door: true,
      paint: true,
    };
    this.multiSelection = { objects: [], doors: [], paint: [] };
    this.clipboard = null;
    this.pendingPaste = null;
  }

  /** Replace the entire session in place — used by document-controller.js's
   * New/Open (Task 6). Resets project, undo/redo history, selection, any
   * active drag, the field-editing session, lastOutcome, and mode, all on
   * this same instance: app.js's pointer wiring and the Grid Settings
   * dialog both hold one stable Editor reference captured at wiring time,
   * so constructing a fresh `new Editor(...)` would leave those
   * integrations pointing at an abandoned instance. */
  replaceProject(project) {
    this.project = project;
    this.history = new UndoHistory(this.history.limit);
    this.mode = MODE_SELECT;
    this.selection = null;
    this.drag = null;
    this.multiSelection = { objects: [], doors: [], paint: [] };
    this.pendingPaste = null;
    this.measurement = null;
    this._fieldSessionOpen = false;
    this._fieldSnapshot = null;
    this.lastOutcome = '';
    this.pendingFocusField = null;
  }

  get plan() {
    return this.project.activeMap;
  }

  get isFieldSessionOpen() {
    return this._fieldSessionOpen;
  }

  /** Mode switches must not just drop `this.drag` — a `move`/`resize` has
   * already pushed undo and mutated the model by the time a mode switch
   * can happen mid-gesture, so it needs the same cancel-and-revert path
   * as `pointerCancel()` (see "Deviations" #5), not a bare reset. */
  setMode(mode) {
    if (!MODES.includes(mode)) {
      throw new Error(`Unknown editor mode: ${mode}`);
    }
    this._cancelActiveDrag();
    this.measurement = null;
    this.pendingPaste = null;
    this.mode = mode;
  }

  /** The glyph the Brush (MODE_PAINT) stamps on the next click/drag —
   * set from the palette picker (app.js), read back to show which
   * palette button is "active." Not validated beyond "a string": an
   * empty string would just make every future stamp an eraser, which is
   * harmless, not a real invariant to guard. */
  setPaintChar(char) {
    this.paintChar = char;
  }

  /** The wall weight the next standalone Wall uses. Rooms are always
   * created single-line and expose their own editable style field once
   * selected. */
  setDrawStyle(style) {
    this.drawStyle = style;
  }

  /** Toggles one category in the Multi-select filter panel — which
   * object kinds (plus doors/paint) a drag or click in MODE_MULTISELECT
   * can pick up. Not undo-tracked — a tool preference, like drawStyle/
   * paintChar, persisted across mode switches but not replaceProject(). */
  setMultiSelectFilter(kind, enabled) {
    this.multiSelectFilter[kind] = enabled;
  }

  // ---------------------------------------------------------- undo/redo

  _pushUndo() {
    this.history.push(this.project.toDict());
  }

  _dropNoopUndo() {
    this.history.dropNoop(this.project.toDict());
  }

  /** Restore `this.project` from an exact snapshot and drop any
   * now-invalid selection. Used by undo/redo/cancelField/
   * pointerCancel-via-_cancelActiveDrag, and applyField's/
   * applyGridSettings's atomic-rejection paths. Always an *exact*
   * restore, including canvas dimensions — no viewport-size preservation.
   * Plan 2 had this preserve the larger of the pre/post canvas size
   * (porting core.py's `_restore_project`), which meant undoing a canvas
   * *enlargement* silently failed to shrink it back. Now that canvas size
   * is a direct, deliberate setting (applyGridSettings), exact restoration
   * is what "undo" should mean. There is currently no multi-map-switching
   * UI in v1, so the old "stay on the same active map name" step is also
   * dropped as dead code, not because it stopped mattering as a concept. */
  /** Restore `this.project` from an exact snapshot and drop any
   * now-invalid selection. Used by undo/redo/cancelField/
   * pointerCancel-via-_cancelActiveDrag, and applyField's/
   * applyGridSettings's/map-commands' atomic-rejection paths. An *exact*
   * restore of everything except which map is active: the map that was
   * active *before* this restore stays active afterward, if it still
   * exists — restoring whatever the snapshot itself recorded would
   * otherwise silently navigate the user to a different map on a plain
   * content undo/redo, since map-switching (switchMap(), below) is
   * deliberately not undo-tracked itself. Falls back to the snapshot's
   * own recorded active map only when the previously-active one no
   * longer exists (undoing/redoing an add/delete/rename that changed
   * which maps exist at all). */
  _restoreProjectFromDict(data) {
    const currentActiveName = this.project.active;
    this.project = Project.fromDict(data);
    if (this.project.getMap(currentActiveName) !== null) {
      this.project.active = currentActiveName;
    }
    if (
      this.selection !== null &&
      this.plan.getObject(this.selection[0], this.selection[1]) === null
    ) {
      this.selection = null;
    }
  }

  /** Shared by `pointerCancel()` and `setMode()`: a `move`/`resize`/`paint`
   * has already pushed undo and mutated the model by the time either can
   * happen mid-gesture, so all three must pop that snapshot and restore
   * it, not just drop the drag state — `paint` mutates continuously as
   * the pointer moves (unlike `draw-room`/`draw-wall`, which only ever
   * touch the model once, at the end), so it needs the same revert path.
   * A `draw-room`/`draw-wall` preview never touched the model, so
   * cancelling one is just discarding it. */
  _cancelActiveDrag() {
    if (this.drag !== null && this.drag.kind === 'measure') this.measurement = null;
    if (
      this.drag !== null &&
      (this.drag.kind === 'move' || this.drag.kind === 'resize' || this.drag.kind === 'paint')
    ) {
      const snapshot = this.history.takeLast();
      if (snapshot !== null) this._restoreProjectFromDict(snapshot);
    }
    this.drag = null;
  }

  undo() {
    const snapshot = this.history.undo(this.project.toDict());
    if (snapshot === null) return false;
    this._restoreProjectFromDict(snapshot);
    return true;
  }

  redo() {
    const snapshot = this.history.redo(this.project.toDict());
    if (snapshot === null) return false;
    this._restoreProjectFromDict(snapshot);
    return true;
  }

  // --------------------------------------------------------- selection

  pickAt(x, y) {
    for (const kind of SELECTABLE_KINDS) {
      const hit = this.plan.hitObject(kind, x, y);
      if (hit !== null) return [kind, hit.id];
    }
    return null;
  }

  deleteSelection() {
    if (!this._multiSelectionIsEmpty()) {
      this._pushUndo();
      for (const [kind, id] of this.multiSelection.objects) this.plan.deleteObject(kind, id);
      for (const key of this.multiSelection.doors) {
        const [x, y] = key.split(',').map(Number);
        this.plan.removeDoorAt(x, y);
      }
      for (const key of this.multiSelection.paint) {
        const [x, y] = key.split(',').map(Number);
        this.plan.setPaint(x, y, null);
      }
      this.multiSelection = { objects: [], doors: [], paint: [] };
      return true;
    }
    if (this.selection === null) return false;
    const [kind, objId] = this.selection;
    this._pushUndo();
    this.plan.deleteObject(kind, objId);
    this.selection = null;
    return true;
  }

  /** Copies whichever selection is currently active — the multi-
   * selection if non-empty, otherwise the single Select-mode selection
   * — to `this.clipboard`. Same "non-empty multi-selection wins" rule
   * as selectionCells()/deleteSelection(), so Ctrl+C always copies
   * exactly what's highlighted. */
  copySelectionToClipboard() {
    if (!this._multiSelectionIsEmpty()) {
      this.clipboard = this.plan.copySelection(this.multiSelection);
      return true;
    }
    if (this.selection !== null) {
      this.clipboard = this.plan.copySelection({
        objects: [this.selection],
        doors: [],
        paint: [],
      });
      return true;
    }
    return false;
  }

  /** Arms a mouse-following paste preview from the current clipboard.
   * `anchor` starts null (no preview cell known yet) until the first
   * updatePendingPaste() call — grid.js supplies that from the next
   * pointermove, which in real use follows within a pixel or two of
   * the Ctrl+V keypress itself. */
  startPendingPaste() {
    if (this.clipboard === null) return false;
    if (this.clipboard.objects.length === 0 && this.clipboard.paint.length === 0) return false;
    this.pendingPaste = { payload: this.clipboard, anchor: null };
    return true;
  }

  updatePendingPaste(x, y) {
    if (this.pendingPaste === null) return;
    this.pendingPaste.anchor = [x, y];
  }

  cancelPendingPaste() {
    this.pendingPaste = null;
  }

  _commitPendingPaste(x, y) {
    this._pushUndo();
    const created = this.plan.pasteSelection(this.pendingPaste.payload, x, y);
    this.pendingPaste = null;
    this.multiSelection = { objects: created.objects, doors: [], paint: created.paint };
    this.selection =
      created.objects.length === 1 && created.paint.length === 0 ? created.objects[0] : null;
  }

  /** Delete whatever's at (x, y) with no prior selection needed — the
   * middle-click-delete gesture (grid.js). Checked in the same order
   * renderGrid() draws on top: a painted glyph is the topmost layer, so
   * it's erased first and nothing else there is touched; then a visible
   * location annotation; then a door; then the topmost remaining selectable
   * object (pickAt's existing priority — same as a plain click in Select
   * mode).
   * A no-op (nothing at that cell) drops the undo entry it just pushed,
   * mirroring _toggleDoor's own success/failure bookkeeping. */
  deleteAt(x, y) {
    this._pushUndo();
    if (this.plan.paintAt(x, y) !== null) {
      this.plan.setPaint(x, y, null);
      return true;
    }
    const location = this.plan.locationAt(x, y);
    if (location !== null) {
      this.plan.deleteLocation(location.id);
      if (
        this.selection !== null &&
        this.selection[0] === 'location' &&
        this.selection[1] === location.id
      ) {
        this.selection = null;
      }
      return true;
    }
    if (this.plan.removeDoorAt(x, y)) return true;
    const picked = this.pickAt(x, y);
    if (picked !== null) {
      const [kind, objId] = picked;
      this.plan.deleteObject(kind, objId);
      if (this.selection !== null && this.selection[0] === kind && this.selection[1] === objId) {
        this.selection = null;
      }
      return true;
    }
    this.history.takeLast();
    return false;
  }

  _clampToPlan(x, y) {
    return [
      Math.min(Math.max(x, 0), this.plan.cols - 1),
      Math.min(Math.max(y, 0), this.plan.rows - 1),
    ];
  }

  // ----------------------------------------------------------- pointer

  pointerDown(x, y, { shiftKey = false } = {}) {
    this.lastOutcome = '';
    if (this._fieldSessionOpen) this.blurField();
    if (this.pendingPaste !== null) {
      this._commitPendingPaste(x, y);
      return;
    }
    if (this.mode === MODE_SELECT) return this._selectDown(x, y);
    if (this.mode === MODE_ROOM) {
      this.drag = { kind: 'draw-room', start: [x, y], current: [x, y] };
      return;
    }
    if (this.mode === MODE_WALL) {
      this.drag = { kind: 'draw-wall', start: [x, y], current: [x, y] };
      return;
    }
    if (this.mode === MODE_DOOR) return this._toggleDoor(x, y);
    if (this.mode === MODE_TEXT) return this._placeOrEditText(x, y);
    if (this.mode === MODE_LOCATION) return this._placeOrEditLocation(x, y);
    if (this.mode === MODE_MEASURE) {
      this.measurement = { start: [x, y], end: [x, y] };
      this.drag = { kind: 'measure', start: [x, y], current: [x, y] };
      return;
    }
    if (this.mode === MODE_TRANSITION) return this._placeOrEditTransition(x, y);
    if (this.mode === MODE_PAINT) {
      this._pushUndo();
      this.drag = { kind: 'paint', start: [x, y], current: [x, y] };
      this.plan.setPaint(x, y, this.paintChar);
      return;
    }
    if (this.mode === MODE_MULTISELECT) {
      this.drag = { kind: 'multiselect', start: [x, y], current: [x, y], additive: shiftKey };
      return;
    }
  }

  pointerMove(rawX, rawY) {
    if (this.drag === null) return;
    const [x, y] = this._clampToPlan(rawX, rawY);
    if (x === this.drag.current[0] && y === this.drag.current[1]) return;
    this.drag.current = [x, y];
    if (this.drag.kind === 'move') this._applyMove(x, y);
    else if (this.drag.kind === 'resize') this._applyResize(x, y);
    else if (this.drag.kind === 'paint') this.plan.setPaint(x, y, this.paintChar);
    else if (this.drag.kind === 'measure') this.measurement.end = [x, y];
  }

  pointerUp(rawX, rawY) {
    const drag = this.drag;
    this.drag = null;
    if (drag === null) return;
    const [x, y] = this._clampToPlan(rawX, rawY);
    if (drag.kind === 'draw-room') return this._finishDrawRoom(drag.start, [x, y]);
    if (drag.kind === 'draw-wall') return this._finishDrawWall(drag.start, [x, y]);
    if (drag.kind === 'draw-transition') return this._finishDrawTransition(drag.start, [x, y]);
    if (drag.kind === 'measure') {
      this.measurement.end = [x, y];
      return;
    }
    if (drag.kind === 'multiselect')
      return this._finishMultiSelect(drag.start, [x, y], drag.additive);
    if (drag.kind === 'move' || drag.kind === 'resize' || drag.kind === 'paint') {
      this._dropNoopUndo();
    }
  }

  pointerCancel() {
    this._cancelActiveDrag();
  }

  _selectDown(x, y) {
    this.multiSelection = { objects: [], doors: [], paint: [] };
    if (this._tryBeginResize(x, y)) return;
    const picked = this.pickAt(x, y);
    this.selection = picked;
    if (picked === null) return;
    const [kind, objId] = picked;
    const obj = this.plan.getObject(kind, objId);
    this._pushUndo();
    this.drag = {
      kind: 'move',
      start: [x, y],
      current: [x, y],
      target: picked,
      grab: [x - obj.x, y - obj.y],
    };
  }

  /** Only the *already-selected* room's/transition's border starts a
   * resize — clicking elsewhere on it selects/moves it instead. A 1x1
   * transition has no border distinct from its single cell — every part
   * of it would otherwise count as "the border," so it could never be
   * dragged to relocate; verified against the desktop app's own
   * `_begin_border_resize`: `if kind != "room" and bounds.w == 1 and
   * bounds.h == 1: return False`. Rooms have no such case (their minimum
   * size is 3x3, never 1x1). */
  _tryBeginResize(x, y) {
    if (
      this.selection === null ||
      (this.selection[0] !== 'room' && this.selection[0] !== 'transition')
    ) {
      return false;
    }
    const kind = this.selection[0];
    const obj = this.plan.getObject(kind, this.selection[1]);
    if (obj === null || !obj.contains(x, y)) return false;
    if (kind !== 'room' && obj.w === 1 && obj.h === 1) return false;
    const edges = new Set();
    if (x === obj.x) edges.add('left');
    if (x === obj.right) edges.add('right');
    if (y === obj.y) edges.add('top');
    if (y === obj.bottom) edges.add('bottom');
    if (edges.size === 0) return false;
    this._pushUndo();
    this.drag = {
      kind: 'resize',
      start: [x, y],
      current: [x, y],
      target: this.selection,
      origin: [obj.x, obj.y, obj.w, obj.h],
      edges,
    };
    return true;
  }

  _applyMove(x, y) {
    const [kind, objId] = this.drag.target;
    const [gx, gy] = this.drag.grab;
    const obj = this.plan.getObject(kind, objId);
    const targetX = Math.max(0, x - gx);
    const targetY = Math.max(0, y - gy);
    this.plan.moveObject(kind, objId, targetX - obj.x, targetY - obj.y);
  }

  _applyResize(x, y) {
    const [kind, objId] = this.drag.target;
    const [ox, oy, ow, oh] = this.drag.origin;
    const minGap = (kind === 'room' ? MIN_ROOM_SIZE : 1) - 1;
    let x1 = ox;
    let y1 = oy;
    let x2 = ox + ow - 1;
    let y2 = oy + oh - 1;
    if (this.drag.edges.has('left')) x1 = Math.min(x, x2 - minGap);
    if (this.drag.edges.has('right')) x2 = Math.max(x, x1 + minGap);
    if (this.drag.edges.has('top')) y1 = Math.min(y, y2 - minGap);
    if (this.drag.edges.has('bottom')) y2 = Math.max(y, y1 + minGap);
    if (kind === 'room') this.plan.resizeRoom(objId, x1, y1, x2 - x1 + 1, y2 - y1 + 1);
    else if (kind === 'transition') {
      this.plan.resizeTransition(objId, x1, y1, x2 - x1 + 1, y2 - y1 + 1);
    }
  }

  _finishDrawRoom(start, end) {
    const [x1, y1, x2, y2] = spanCorners(start, end);
    if (x2 - x1 < MIN_ROOM_SIZE - 1 || y2 - y1 < MIN_ROOM_SIZE - 1) {
      this.lastOutcome = `Room must be at least ${MIN_ROOM_SIZE}x${MIN_ROOM_SIZE} cells.`;
      return;
    }
    this._pushUndo();
    const room = this.plan.addRoom(x1, y1, x2 - x1 + 1, y2 - y1 + 1, '', DEFAULT_DRAW_STYLE);
    this.selection = ['room', room.id];
    this.pendingFocusField = 'name';
  }

  _finishDrawWall(start, end) {
    const endpoint = orthogonalEndpoint(start, end);
    if (start[0] === endpoint[0] && start[1] === endpoint[1]) {
      this.lastOutcome = 'Drag further to draw a wall segment.';
      return;
    }
    this._pushUndo();
    const segment = this.plan.addSegment(
      start[0],
      start[1],
      endpoint[0],
      endpoint[1],
      this.drawStyle,
    );
    this.selection = ['segment', segment.id];
  }

  /** Resolves a completed Multi-select drag/click into `multiSelection`.
   * A click (start === end) picks just the topmost matching thing under
   * that one cell (layering: paint, then location, then door, then the
   * topmost remaining object — the same order deleteAt's middle-click-
   * delete already uses). A real drag matches every enabled category
   * whose bounds intersect the rectangle. `additive` (Shift held at
   * pointerDown) merges into the existing selection instead of
   * replacing it, deduplicated so re-dragging over the same area is a
   * no-op, not a pile of duplicate entries. */
  _finishMultiSelect(start, end, additive) {
    const [x1, y1, x2, y2] = spanCorners(start, end);
    const isClick = start[0] === end[0] && start[1] === end[1];
    const found = isClick
      ? this._multiSelectClickAt(start[0], start[1])
      : this._multiSelectRect(x1, y1, x2, y2);
    this.multiSelection = additive
      ? {
          objects: dedupeObjectPairs([...this.multiSelection.objects, ...found.objects]),
          doors: dedupeKeys([...this.multiSelection.doors, ...found.doors]),
          paint: dedupeKeys([...this.multiSelection.paint, ...found.paint]),
        }
      : found;
  }

  _multiSelectRect(x1, y1, x2, y2) {
    const objectKinds = ['room', 'segment', 'note', 'transition', 'location'].filter(
      (kind) => this.multiSelectFilter[kind],
    );
    const objects = objectKinds.length ? this.plan.objectsInRect(x1, y1, x2, y2, objectKinds) : [];
    const doors = this.multiSelectFilter.door ? this._doorKeysInRect(x1, y1, x2, y2) : [];
    const paint = this.multiSelectFilter.paint ? this._paintKeysInRect(x1, y1, x2, y2) : [];
    return { objects, doors, paint };
  }

  _multiSelectClickAt(x, y) {
    const empty = { objects: [], doors: [], paint: [] };
    if (this.multiSelectFilter.paint && this.plan.paintAt(x, y) !== null) {
      return { ...empty, paint: [`${x},${y}`] };
    }
    if (this.multiSelectFilter.location) {
      const location = this.plan.locationAt(x, y);
      if (location !== null) return { ...empty, objects: [['location', location.id]] };
    }
    if (this.multiSelectFilter.door) {
      const doorKey = this._doorKeyAt(x, y);
      if (doorKey !== null) return { ...empty, doors: [doorKey] };
    }
    for (const kind of ['note', 'transition', 'room', 'segment']) {
      if (!this.multiSelectFilter[kind]) continue;
      const hit = this.plan.hitObject(kind, x, y);
      if (hit !== null) return { ...empty, objects: [[kind, hit.id]] };
    }
    return empty;
  }

  _doorKeyAt(x, y) {
    for (const door of this.plan.doors) {
      const cell = this.plan.doorCell(door);
      if (cell !== null && cell[0] === x && cell[1] === y) return `${x},${y}`;
    }
    return null;
  }

  _doorKeysInRect(x1, y1, x2, y2) {
    const keys = [];
    for (const door of this.plan.doors) {
      const cell = this.plan.doorCell(door);
      if (cell === null) continue;
      const [x, y] = cell;
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) keys.push(`${x},${y}`);
    }
    return keys;
  }

  _paintKeysInRect(x1, y1, x2, y2) {
    const keys = [];
    for (const key of this.plan.paint.keys()) {
      const [x, y] = key.split(',').map(Number);
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) keys.push(key);
    }
    return keys;
  }

  _multiSelectionIsEmpty() {
    return (
      this.multiSelection.objects.length === 0 &&
      this.multiSelection.doors.length === 0 &&
      this.multiSelection.paint.length === 0
    );
  }

  _toggleDoor(x, y) {
    this._pushUndo();
    const toggled = this.plan.toggleDoor(x, y);
    if (!toggled) {
      this.history.takeLast();
      this.lastOutcome = 'Doors go on a wall, not open floor.';
    }
  }

  _placeOrEditText(x, y) {
    let note = this.plan.noteAt(x, y);
    if (note === null) {
      this._pushUndo();
      note = this.plan.addNote(x, y, NEW_NOTE_TEXT);
    }
    this.selection = ['note', note.id];
  }

  _placeOrEditLocation(x, y) {
    let location = this.plan.locationAt(x, y);
    if (location === null) {
      this._pushUndo();
      location = this.plan.addLocation(
        x,
        y,
        DEFAULT_LOCATION_LABEL,
        DEFAULT_LOCATION_SYMBOL,
        DEFAULT_LOCATION_LABEL_POSITION,
      );
    }
    this.selection = ['location', location.id];
    this.pendingFocusField = 'label';
  }

  /** Pointer-down in Transition mode: an existing transition under the
   * pointer is selected (and its target field requested for focus)
   * rather than drawing a new one over it — otherwise editing an
   * existing transition would be surprisingly easy to accidentally
   * duplicate. Matches the desktop app's MODE_PORTAL dispatch exactly. */
  _placeOrEditTransition(x, y) {
    const existing = this.plan.transitionAt(x, y);
    if (existing !== null) {
      this.selection = ['transition', existing.id];
      this.pendingFocusField = 'target';
      return;
    }
    this.drag = { kind: 'draw-transition', start: [x, y], current: [x, y] };
  }

  /** No minimum size — unlike _finishDrawRoom, a click-without-drag (start
   * === end) legitimately places a 1x1 marker; spanCorners already
   * produces a 1x1 span for that case, so no special-casing is needed
   * here. Matches the desktop app's `_finish_draw_portal`: target
   * defaults to the first *other* map in the project, or blank if this
   * is the only map. */
  _finishDrawTransition(start, end) {
    const [x1, y1, x2, y2] = spanCorners(start, end);
    this._pushUndo();
    const others = this.project.mapNames().filter((name) => name !== this.plan.name);
    const spot = this.plan.addTransition(x1, y1, x2 - x1 + 1, y2 - y1 + 1, others[0] ?? '');
    this.selection = ['transition', spot.id];
    this.pendingFocusField = 'target';
  }

  // ------------------------------------------------------- field editing

  fieldValues() {
    if (this.selection === null) return null;
    const spec = fieldSpecFor(this.selection[0]);
    if (spec === null) return null;
    return spec.load(this.plan, this.selection[1]);
  }

  /** Apply live field edits (called on every keystroke, matching Python's
   * `apply_to_model`). The dimension cap is enforced here as an editor
   * invariant, not only as `grid.js`'s DOM-side `GridDimensionError` —
   * `setNoteText` can grow the plan's `cols`/`rows` arbitrarily (a long
   * pasted line), and that must be rejected atomically: apply against a
   * per-call checkpoint, and if the result would exceed
   * MAX_CANVAS_DIMENSION, hard-revert immediately (never leaving the plan
   * over-cap even transiently) rather than let a later DOM build throw
   * after the fact. This is independent of the outer field-editing
   * session's undo snapshot (`focusField`/`blurField`), which still sees
   * only the net, in-cap result of every accepted keystroke. */
  applyField(values) {
    if (this.selection === null) return { ok: true };
    const spec = fieldSpecFor(this.selection[0]);
    if (spec === null) return { ok: true };
    const beforeApply = this.project.toDict();
    spec.apply(this.plan, this.selection[1], values);
    if (this.plan.cols > MAX_CANVAS_DIMENSION || this.plan.rows > MAX_CANVAS_DIMENSION) {
      this._restoreProjectFromDict(beforeApply);
      this.lastOutcome = `That would grow the canvas past ${MAX_CANVAS_DIMENSION}x${MAX_CANVAS_DIMENSION} — edit rejected.`;
      return { ok: false, reason: this.lastOutcome };
    }
    return { ok: true };
  }

  focusField() {
    if (this._fieldSessionOpen) return;
    this._fieldSnapshot = this.project.toDict();
    this._pushUndo();
    this._fieldSessionOpen = true;
  }

  blurField() {
    if (!this._fieldSessionOpen) return;
    this._fieldSessionOpen = false;
    this._fieldSnapshot = null;
    if (this.selection !== null && this.selection[0] === 'note') {
      const note = this.plan.getNote(this.selection[1]);
      if (note !== null && note.text.trim() === '') {
        this.plan.deleteNote(note.id);
        this.selection = null;
      }
    }
    this._dropNoopUndo();
  }

  cancelField() {
    if (!this._fieldSessionOpen) return;
    const snapshot = this._fieldSnapshot;
    this._fieldSessionOpen = false;
    this._fieldSnapshot = null;
    this._restoreProjectFromDict(snapshot);
    this._dropNoopUndo();
  }

  // ------------------------------------------------------- map commands

  /** Shared by moveMap/addMap/renameMap/removeMap: push undo, attempt the
   * mutation via `fn` (truthy return = success), and either drop the
   * entry if it turned out to be a no-op (via the existing
   * _dropNoopUndo, e.g. renaming to the same name or moving to the same
   * position) or fully roll back and discard the entry on rejection —
   * never leaving a stray undo entry for a duplicate name, occupied
   * cell, or forbidden last-map deletion. `fn` may either return a
   * falsy value (moveMap) or throw (addMap/renameMap/removeMap, which
   * all throw on rejection at the Project layer) — both are treated as
   * rejection. */
  _runMapCommand(fn) {
    const before = this.project.toDict();
    this._pushUndo();
    let ok;
    try {
      ok = Boolean(fn());
    } catch {
      ok = false;
    }
    if (!ok) {
      this._restoreProjectFromDict(before);
      this.history.takeLast();
      return false;
    }
    this._dropNoopUndo();
    return true;
  }

  moveMap(name, col, row) {
    return this._runMapCommand(() => this.project.moveMap(name, col, row));
  }

  addMap(name, col, row) {
    return this._runMapCommand(() => {
      this.project.addMap(name, 80, 24, { overmapCol: col, overmapRow: row });
      return true;
    });
  }

  renameMap(oldName, newName) {
    return this._runMapCommand(() => {
      this.project.renameMap(oldName, newName);
      return true;
    });
  }

  removeMap(name) {
    return this._runMapCommand(() => {
      this.project.removeMap(name);
      return true;
    });
  }

  swapMaps(nameA, nameB) {
    return this._runMapCommand(() => this.project.swapMaps(nameA, nameB));
  }

  /** Cancels any active pointer gesture and finalizes (commits, never
   * discards) an open field-editing session — shared by switchMap() and
   * by the final wiring task's "open the Overmap view" handler, since
   * the canvas becomes hidden either way and needs the same cleanup.
   * Deliberately does not touch selection or mode — merely opening the
   * Overmap without switching maps should leave you exactly where you
   * were if you close it again without picking anything. */
  pauseInteraction() {
    this._cancelActiveDrag();
    this.measurement = null;
    this.pendingPaste = null;
    this.blurField();
  }

  /** NOT undo-tracked — switching which map is active is navigation, not
   * an edit. Resets selection/pendingFocusField/lastOutcome and mode back
   * to Select, on top of pauseInteraction()'s gesture/field-session
   * cleanup, since actually navigating to a different map should leave a
   * predictable state (unlike merely opening/closing the Overmap without
   * switching, which preserves them). */
  switchMap(name) {
    if (this.project.getMap(name) === null) return false;
    this.pauseInteraction();
    const switched = this.project.switch(name);
    this.selection = null;
    this.pendingFocusField = null;
    this.lastOutcome = '';
    this.mode = MODE_SELECT;
    return switched;
  }

  /** Step to the next/previous map in `project.maps`' own array order (the
   * same order the File menu and Overmap already list them in) — `1` for
   * next, `-1` for previous, wrapping at either end. A single-map project
   * has nothing to cycle to. Reuses `switchMap()` as-is: not undo-tracked,
   * resets selection/mode to Select, same as every other navigation. */
  cycleMap(direction) {
    const names = this.project.mapNames();
    if (names.length <= 1) return false;
    const index = names.indexOf(this.plan.name);
    const nextIndex = (index + direction + names.length) % names.length;
    return this.switchMap(names[nextIndex]);
  }

  /** The single shared implementation behind both double-click-a-
   * transition and an explicit "Go to map" info-panel action (final
   * wiring task) — both call this instead of duplicating the
   * target-status check, so navigating from a transition and navigating
   * from the Overmap always go through the exact same switchMap() path.
   * Refuses to navigate (returning false and setting lastOutcome to the
   * reason) when the transition's target isn't resolvable. */
  travelToTransition(transitionId) {
    const spot = this.plan.getTransition(transitionId);
    if (spot === null) return false;
    const result = transitionTargetStatus(this.project, this.plan, spot);
    if (result.status !== 'ok') {
      this.lastOutcome = result.message;
      return false;
    }
    return this.switchMap(spot.target);
  }

  // ------------------------------------------------------- grid settings

  /** Validates and atomically applies the grid-settings dialog's fields —
   * canvas cols/rows, cell pixel width/height, and the scale display
   * settings — as one undo-tracked operation. Returns {ok: false, reason}
   * without touching the model at all if any value is invalid; nothing is
   * applied until everything validates. Canvas cols/rows must stay within
   * 1..MAX_CANVAS_DIMENSION — grid.js's GridDimensionError is a DOM-side
   * backstop, not the only guard (same principle as applyField's
   * cap-enforcement). Shrinking cols/rows below existing content is not
   * an error: plan.setCanvasSize's own clamp handles that by growing back
   * up to fit, exactly like it always has. */
  applyGridSettings({ cols, rows, cellWidth, cellHeight, metersPerCell, showScale, glyphScale }) {
    if (!Number.isInteger(cols) || cols < 1 || cols > MAX_CANVAS_DIMENSION) {
      return { ok: false, reason: `Columns must be between 1 and ${MAX_CANVAS_DIMENSION}.` };
    }
    if (!Number.isInteger(rows) || rows < 1 || rows > MAX_CANVAS_DIMENSION) {
      return { ok: false, reason: `Rows must be between 1 and ${MAX_CANVAS_DIMENSION}.` };
    }
    if (!Number.isInteger(cellWidth) || cellWidth < 4 || cellWidth > 128) {
      return { ok: false, reason: 'Cell width must be between 4 and 128 pixels.' };
    }
    if (!Number.isInteger(cellHeight) || cellHeight < 4 || cellHeight > 128) {
      return { ok: false, reason: 'Cell height must be between 4 and 128 pixels.' };
    }
    if (
      metersPerCell !== null &&
      (typeof metersPerCell !== 'number' || !Number.isFinite(metersPerCell) || metersPerCell < 0.01)
    ) {
      return { ok: false, reason: 'Meters per cell must be at least 0.01, or blank.' };
    }
    if (typeof showScale !== 'boolean') {
      return { ok: false, reason: 'Show scale must be true or false.' };
    }
    if (
      typeof glyphScale !== 'number' ||
      !Number.isFinite(glyphScale) ||
      glyphScale < 0.2 ||
      glyphScale > 2
    ) {
      return { ok: false, reason: 'Text size must be between 0.2 and 2.' };
    }
    this._pushUndo();
    this.plan.setCanvasSize(cols, rows);
    this.project.cellWidth = cellWidth;
    this.project.cellHeight = cellHeight;
    this.project.metersPerCell = metersPerCell;
    // showScale is already a validated boolean at this point, so this AND
    // can't produce a truthy-but-non-boolean value the way an unvalidated
    // string like "yes" would (JS truthiness, not a real invariant check) —
    // the bug this line guards against.
    this.project.showScale = showScale && metersPerCell !== null;
    this.project.glyphScale = glyphScale;
    this._dropNoopUndo();
    return { ok: true };
  }

  // -------------------------------------------------------- redraw hints

  /** Cell keys ("x,y") covered by the current selection, for grid.js to
   * highlight. Segments use their actual stair-stepped cells; rooms and
   * notes use their bounding rect (identical for both, since both are
   * plain RectBounds). */
  selectionCells() {
    if (!this._multiSelectionIsEmpty()) return this._multiSelectionCells();
    if (this.selection === null) return new Set();
    const [kind, objId] = this.selection;
    const obj = this.plan.getObject(kind, objId);
    if (obj === null) return new Set();
    const cells = new Set();
    if (kind === 'segment' || kind === 'location') {
      for (const [x, y] of obj.cells()) cells.add(`${x},${y}`);
      return cells;
    }
    for (let y = obj.y; y <= obj.bottom; y++) {
      for (let x = obj.x; x <= obj.right; x++) cells.add(`${x},${y}`);
    }
    return cells;
  }

  _multiSelectionCells() {
    const cells = new Set();
    for (const [kind, id] of this.multiSelection.objects) {
      const obj = this.plan.getObject(kind, id);
      if (obj === null) continue;
      if (kind === 'segment' || kind === 'location') {
        for (const [x, y] of obj.cells()) cells.add(`${x},${y}`);
        continue;
      }
      for (let y = obj.y; y <= obj.bottom; y++) {
        for (let x = obj.x; x <= obj.right; x++) cells.add(`${x},${y}`);
      }
    }
    for (const key of this.multiSelection.doors) cells.add(key);
    for (const key of this.multiSelection.paint) cells.add(key);
    return cells;
  }

  /** Cell keys covered by an in-progress ROOM/WALL draw drag, for grid.js
   * to preview before the object actually exists. */
  previewCells() {
    if (this.pendingPaste !== null) {
      if (this.pendingPaste.anchor === null) return new Set();
      return pastePreviewCells(this.pendingPaste.payload, ...this.pendingPaste.anchor);
    }
    if (this.measurement !== null) {
      return new Set(
        rasterLineCells(this.measurement.start, this.measurement.end).map(([x, y]) => `${x},${y}`),
      );
    }
    if (this.drag === null) return new Set();
    const cells = new Set();
    if (
      this.drag.kind === 'draw-room' ||
      this.drag.kind === 'draw-transition' ||
      this.drag.kind === 'multiselect'
    ) {
      const [x1, y1, x2, y2] = spanCorners(this.drag.start, this.drag.current);
      for (let y = y1; y <= y2; y++) {
        for (let x = x1; x <= x2; x++) cells.add(`${x},${y}`);
      }
      return cells;
    }
    if (this.drag.kind === 'draw-wall') {
      const [ex, ey] = orthogonalEndpoint(this.drag.start, this.drag.current);
      const [sx, sy] = this.drag.start;
      if (sy === ey) {
        for (let x = Math.min(sx, ex); x <= Math.max(sx, ex); x++) cells.add(`${x},${sy}`);
      } else {
        for (let y = Math.min(sy, ey); y <= Math.max(sy, ey); y++) cells.add(`${sx},${y}`);
      }
      return cells;
    }
    return cells;
  }
}
