/**
 * The floor-plan object model: rooms, doors, wall segments, notes,
 * transitions, zones, the FloorPlan they live on, and the Project that
 * holds named maps. Ports src/planwright/objects.py, plan.py, project.py
 * field-for-field and behavior-for-behavior — this is the pure data layer,
 * no DOM, no browser APIs.
 */

export const UP = 1;
export const RIGHT = 2;
export const DOWN = 4;
export const LEFT = 8;

export const MIN_ROOM_SIZE = 3;

export const EDGE_TOP = 'top';
export const EDGE_RIGHT = 'right';
export const EDGE_BOTTOM = 'bottom';
export const EDGE_LEFT = 'left';
export const HORIZONTAL_EDGES = [EDGE_TOP, EDGE_BOTTOM];

/** A DOM-safe upper bound on map dimensions, enforced by project-codec.js
 * when loading (not here) — see the web migration design spec. */
export const MAX_CANVAS_DIMENSION = 200;

/** Signed-integer bound on overmap_col/overmap_row — generous enough for
 * any real project, tight enough that a corrupt/malicious file can't
 * produce pathological Overmap rendering geometry. */
export const OVERMAP_COORD_CAP = 10000;

/** Split a string into an array of Unicode code points (not UTF-16 code
 * units). JS's `.length`/indexing/`.slice()` count UTF-16 code units, so an
 * astral character (e.g. most emoji, code point > U+FFFF) counts as 2 and
 * naive slicing can split its surrogate pair — Python's `len()`/indexing
 * count actual code points. Verified directly: `len('🏰CASTLE')` is 7 in
 * Python but `'🏰CASTLE'.length` is 8 in JS; `Array.from('🏰CASTLE').length`
 * correctly gives 7. Used anywhere label/note text length or slicing needs
 * to match Python. */
export function codePoints(s) {
  return Array.from(s);
}

/** Split a room label into (id, name): a first line of "(X)" is the id. */
export function splitLabel(label) {
  const lines = label.split('\n');
  const first = lines[0];
  const firstCps = codePoints(first);
  if (firstCps.length > 2 && first.startsWith('(') && first.endsWith(')')) {
    return [firstCps.slice(1, -1).join(''), lines.slice(1).join('\n')];
  }
  return ['', label];
}

/** Inverse of splitLabel: compose a room label from an id and a name. */
export function joinLabel(ident, name) {
  const parts = [];
  const trimmedIdent = ident.trim();
  if (trimmedIdent) parts.push(`(${trimmedIdent})`);
  if (name) parts.push(name);
  return parts.join('\n');
}

class RectBounds {
  get right() {
    return this.x + this.w - 1;
  }

  get bottom() {
    return this.y + this.h - 1;
  }

  contains(px, py) {
    return this.x <= px && px <= this.right && this.y <= py && py <= this.bottom;
  }

  moveBy(dx, dy) {
    this.x += dx;
    this.y += dy;
  }
}

export class Room extends RectBounds {
  constructor({ id, x, y, w, h, label = '', description = '', style = 'single' }) {
    super();
    this.id = id;
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.label = label;
    this.description = description;
    // 'single' or 'double' — which Unicode box-drawing weight render.js
    // uses for this room's walls. New rooms start single-line and the
    // selected-room panel can change this afterward; adjacent rooms/segments
    // of different styles produce a mixed-weight junction character where
    // their walls meet (see render.js's charForMasks).
    this.style = style;
  }

  edgeLength(edge) {
    return HORIZONTAL_EDGES.includes(edge) ? this.w : this.h;
  }

  /** Return [edge, offset] if (px, py) lies on a wall, excluding corners. */
  edgeAt(px, py) {
    if (!this.contains(px, py)) return null;
    const onTop = py === this.y;
    const onBottom = py === this.bottom;
    const onLeft = px === this.x;
    const onRight = px === this.right;
    if ((onTop || onBottom) && (onLeft || onRight)) return null;
    if (onTop) return [EDGE_TOP, px - this.x];
    if (onBottom) return [EDGE_BOTTOM, px - this.x];
    if (onLeft) return [EDGE_LEFT, py - this.y];
    if (onRight) return [EDGE_RIGHT, py - this.y];
    return null;
  }

  doorCell(edge, offset) {
    if (edge === EDGE_TOP) return [this.x + offset, this.y];
    if (edge === EDGE_BOTTOM) return [this.x + offset, this.bottom];
    if (edge === EDGE_LEFT) return [this.x, this.y + offset];
    return [this.right, this.y + offset];
  }

  toDict() {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      w: this.w,
      h: this.h,
      label: this.label,
      description: this.description,
      style: this.style,
    };
  }
}

/** A door is anchored to exactly one of a room's edge (existing) or a
 * standalone wall segment (new) — `offset` means "how far along that
 * anchor," in each case recomputed fresh from the anchor's *current*
 * position/cells() every time doorCell() is called, so a door never
 * needs its own position updated when its room/segment moves. A
 * segment-anchored door has no `edge`: a WallSegment is a straight
 * line, not a rectangle with four named sides. */
export class Door {
  constructor({ room_id = null, edge = null, segment_id = null, offset }) {
    this.room_id = room_id;
    this.edge = edge;
    this.segment_id = segment_id;
    this.offset = offset;
  }

  toDict() {
    if (this.segment_id !== null) {
      return { segment_id: this.segment_id, offset: this.offset };
    }
    return { room_id: this.room_id, edge: this.edge, offset: this.offset };
  }
}

export class WallSegment extends RectBounds {
  constructor({ id, x1, y1, x2, y2, style = 'single' }) {
    super();
    this.id = id;
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.style = style; // see Room's `style` field for what this controls
  }

  get x() {
    return this.x1;
  }

  get y() {
    return this.y1;
  }

  get w() {
    return this.x2 - this.x1 + 1;
  }

  get h() {
    return this.y2 - this.y1 + 1;
  }

  cells() {
    if (this.y1 === this.y2) {
      const out = [];
      for (let x = this.x1; x <= this.x2; x++) out.push([x, this.y1]);
      return out;
    }
    const out = [];
    for (let y = this.y1; y <= this.y2; y++) out.push([this.x1, y]);
    return out;
  }

  contains(px, py) {
    return this.cells().some(([cx, cy]) => cx === px && cy === py);
  }

  moveBy(dx, dy) {
    this.x1 += dx;
    this.x2 += dx;
    this.y1 += dy;
    this.y2 += dy;
  }

  toDict() {
    return { id: this.id, x1: this.x1, y1: this.y1, x2: this.x2, y2: this.y2, style: this.style };
  }
}

export class Transition extends RectBounds {
  constructor({ id, x, y, w = 1, h = 1, target = '', label = '' }) {
    super();
    this.id = id;
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.target = target;
    this.label = label;
  }

  toDict() {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      w: this.w,
      h: this.h,
      target: this.target,
      label: this.label,
    };
  }
}

/** Whether a transition's target resolves to a real, different map in the
 * project — the one helper behind the Overmap connector decision, the
 * per-map "unresolved" badge, and the inline warning on a selected
 * transition, so "what counts as valid" can never drift between them. */
export function transitionTargetStatus(project, sourceMap, transition) {
  const target = transition.target;
  if (!target) {
    return { status: 'empty', message: 'No target selected.' };
  }
  if (target === sourceMap.name) {
    return { status: 'self', message: 'A transition cannot target its own map.' };
  }
  if (project.getMap(target) === null) {
    return { status: 'missing', message: `Target map '${target}' does not exist.` };
  }
  return { status: 'ok', message: null };
}

export class Zone extends RectBounds {
  constructor({ id, x, y, w = 1, h = 1, name = '', description = '' }) {
    super();
    this.id = id;
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.name = name;
    this.description = description;
  }

  toDict() {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      w: this.w,
      h: this.h,
      name: this.name,
      description: this.description,
    };
  }
}

export class TextNote extends RectBounds {
  constructor({ id, x, y, text }) {
    super();
    this.id = id;
    this.x = x;
    this.y = y;
    this.text = text;
  }

  lines() {
    return this.text.split('\n');
  }

  get w() {
    return Math.max(0, ...this.lines().map((line) => codePoints(line).length));
  }

  get h() {
    return this.lines().length;
  }

  contains(px, py) {
    const lines = this.lines();
    for (let dy = 0; dy < lines.length; dy++) {
      if (py === this.y + dy && this.x <= px && px < this.x + codePoints(lines[dy]).length) {
        return true;
      }
    }
    return false;
  }

  toDict() {
    return { id: this.id, x: this.x, y: this.y, text: this.text };
  }
}

/** A named point on a regional/world map. `x`/`y` are the marker's
 * position; the label is rendered one row above or below and centered on
 * that marker. Unlike a TextNote, the marker and label remain one object
 * when selected, moved, edited, saved, or deleted. */
export class Location {
  constructor({ id, x, y, label = '', description = '', symbol = '@', label_position = 'above' }) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.label = label;
    this.description = description;
    this.symbol = symbol;
    this.labelPosition = label_position;
  }

  get labelWidth() {
    return Math.max(0, ...this.label.split('\n').map((line) => codePoints(line).length));
  }

  get labelX() {
    const firstLine = this.label.split('\n')[0] ?? '';
    return this.x - Math.floor(codePoints(firstLine).length / 2);
  }

  get labelY() {
    if (this.labelPosition === 'below') return this.y + 1;
    return this.y - this.label.split('\n').length;
  }

  labelPlacements() {
    if (!this.label) return [];
    return this.label.split('\n').map((line, index) => {
      const lineWidth = codePoints(line).length;
      return [this.x - Math.floor(lineWidth / 2), this.labelY + index, line];
    });
  }

  get right() {
    return this.labelPlacements().reduce(
      (right, [x, , line]) => Math.max(right, x + codePoints(line).length - 1),
      this.x,
    );
  }

  get bottom() {
    return this.labelPlacements().reduce((bottom, [, y]) => Math.max(bottom, y), this.y);
  }

  contains(px, py) {
    if (px === this.x && py === this.y) return true;
    return this.labelPlacements().some(
      ([x, y, line]) => py === y && x <= px && px < x + codePoints(line).length,
    );
  }

  cells() {
    const cells = [[this.x, this.y]];
    for (const [x, y, line] of this.labelPlacements()) {
      for (let dx = 0; dx < codePoints(line).length; dx++) cells.push([x + dx, y]);
    }
    return cells;
  }

  moveBy(dx, dy) {
    this.x += dx;
    this.y += dy;
  }

  toDict() {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      label: this.label,
      description: this.description,
      symbol: this.symbol,
      label_position: this.labelPosition,
    };
  }
}

// Hit-test priority: small things on top, big things underneath.
const HIT_ORDER = ['location', 'note', 'transition', 'room', 'segment', 'zone'];

export class FloorPlan {
  constructor({ cols = 80, rows = 24, name = 'floor0', overmapCol = 0, overmapRow = 0 } = {}) {
    this.cols = cols;
    this.rows = rows;
    this.name = name;
    this.overmapCol = overmapCol;
    this.overmapRow = overmapRow;
    this.rooms = [];
    this.doors = [];
    this.segments = [];
    this.notes = [];
    this.locations = [];
    this.transitions = [];
    this.zones = [];
    // A free-form paint layer: "x,y" -> a single character, stamped by
    // the Brush tool (editor.js's MODE_PAINT) from a palette of glyphs
    // (box-drawing, shading, themed symbol sets). Deliberately a sparse
    // map keyed by position, not a per-cell object with its own id —
    // painting a large area shouldn't create hundreds of undo-tracked
    // objects; the whole gesture is one undo step at the Project level,
    // same as drawing a room or a wall. Unlike a transition's label,
    // paint always wins over whatever else renderGrid() would have
    // drawn there (wall, door, room label, note) — it's the topmost
    // layer, by design.
    this.paint = new Map();
    this._nextId = 1;
    this.rev = 0;
  }

  // ---------------------------------------------------------------- paint

  /** Stamp `char` at (x, y), or erase whatever's painted there if `char`
   * is null/empty. */
  setPaint(x, y, char) {
    const key = `${x},${y}`;
    if (char) {
      this.paint.set(key, char);
    } else {
      this.paint.delete(key);
    }
    this._touch();
  }

  paintAt(x, y) {
    return this.paint.get(`${x},${y}`) ?? null;
  }

  // ------------------------------------------------------------------ ids

  _newId() {
    const value = this._nextId;
    this._nextId += 1;
    return value;
  }

  _touch() {
    this.rev += 1;
  }

  // -------------------------------------------------------- generic verbs

  _objects(kind) {
    switch (kind) {
      case 'room':
        return this.rooms;
      case 'segment':
        return this.segments;
      case 'note':
        return this.notes;
      case 'location':
        return this.locations;
      case 'transition':
        return this.transitions;
      case 'zone':
        return this.zones;
      default:
        throw new Error(`Unknown object kind: ${kind}`);
    }
  }

  getObject(kind, objId) {
    return this._objects(kind).find((obj) => obj.id === objId) ?? null;
  }

  moveObject(kind, objId, dx, dy) {
    const obj = this.getObject(kind, objId);
    if (obj === null) return;
    obj.moveBy(Math.max(dx, -obj.x), Math.max(dy, -obj.y));
    this._growToFit(obj.right, obj.bottom);
    this._touch();
  }

  deleteObject(kind, objId) {
    const objects = this._objects(kind);
    const kept = objects.filter((obj) => obj.id !== objId);
    objects.length = 0;
    objects.push(...kept);
    if (kind === 'room') {
      this.doors = this.doors.filter((door) => door.room_id !== objId);
    }
    if (kind === 'segment') {
      this.doors = this.doors.filter((door) => door.segment_id !== objId);
    }
    this._touch();
  }

  objectAt(px, py) {
    for (const kind of HIT_ORDER) {
      const hit = this.hitObject(kind, px, py);
      if (hit !== null) return [kind, hit.id];
    }
    return null;
  }

  /** [kind, id] of every object whose bounds intersect the cell rect. */
  objectsInRect(x1, y1, x2, y2, kinds) {
    const hits = [];
    for (const kind of kinds) {
      for (const obj of this._objects(kind)) {
        if (kind === 'zone') {
          const inside = obj.x >= x1 && obj.right <= x2 && obj.y >= y1 && obj.bottom <= y2;
          if (inside) hits.push([kind, obj.id]);
        } else if (obj.x <= x2 && obj.right >= x1 && obj.y <= y2 && obj.bottom >= y1) {
          hits.push([kind, obj.id]);
        }
      }
    }
    return hits;
  }

  /** The topmost object of `kind` at a cell (smallest room wins). */
  hitObject(kind, px, py) {
    if (kind === 'room') {
      const hits = this.rooms.filter((room) => room.contains(px, py));
      if (hits.length === 0) return null;
      return hits.reduce((best, room) => (room.w * room.h < best.w * best.h ? room : best));
    }
    const objects = this._objects(kind);
    for (let i = objects.length - 1; i >= 0; i--) {
      if (objects[i].contains(px, py)) return objects[i];
    }
    return null;
  }

  // ---------------------------------------------------------------- rooms

  getRoom(roomId) {
    return this.getObject('room', roomId);
  }

  addRoom(x, y, w, h, label = '', style = 'single') {
    if (w < MIN_ROOM_SIZE || h < MIN_ROOM_SIZE) {
      throw new Error(`Rooms must be at least ${MIN_ROOM_SIZE}x${MIN_ROOM_SIZE} cells.`);
    }
    const room = new Room({ id: this._newId(), x, y, w, h, label, style });
    this.rooms.push(room);
    this._growToFit(room.right, room.bottom);
    this._touch();
    return room;
  }

  moveRoom(roomId, dx, dy) {
    this.moveObject('room', roomId, dx, dy);
  }

  resizeRoom(roomId, x, y, w, h) {
    const room = this.getRoom(roomId);
    if (room === null) return;
    room.x = Math.max(0, x);
    room.y = Math.max(0, y);
    room.w = Math.max(MIN_ROOM_SIZE, w);
    room.h = Math.max(MIN_ROOM_SIZE, h);
    for (const door of this.doors) {
      if (door.room_id === roomId) {
        door.offset = Math.min(Math.max(door.offset, 1), room.edgeLength(door.edge) - 2);
      }
    }
    this._growToFit(room.right, room.bottom);
    this._touch();
  }

  setRoomLabel(roomId, label) {
    const room = this.getRoom(roomId);
    if (room !== null) {
      room.label = label;
      this._touch();
    }
  }

  setRoomDescription(roomId, description) {
    const room = this.getRoom(roomId);
    if (room !== null) {
      room.description = description;
      this._touch();
    }
  }

  setRoomStyle(roomId, style) {
    const room = this.getRoom(roomId);
    if (room !== null && (style === 'single' || style === 'double')) {
      room.style = style;
      this._touch();
    }
  }

  /** Clipboard payload for a group of rooms/segments/zones/notes/
   * transitions/locations: plain data, positions relative to `origin`
   * (or the group's own top-left corner, if `origin` is omitted),
   * attached doors included for rooms/segments. Usable on any map.
   * `origin`, when given, lets a caller (copySelection, below) place
   * this payload on the *same* shared origin as a parallel paint-cell
   * array it's normalizing alongside — self-computing a origin here
   * would normalize object positions and paint positions against two
   * different mins, misaligning them on paste. */
  copyObjects(targets, origin = null) {
    const objects = [];
    for (const [kind, objId] of targets) {
      const obj = this.getObject(kind, objId);
      if (obj !== null) objects.push([kind, obj]);
    }
    if (objects.length === 0) return [];
    const minX = origin !== null ? origin.x : Math.min(...objects.map(([, obj]) => obj.x));
    const minY = origin !== null ? origin.y : Math.min(...objects.map(([, obj]) => obj.y));
    const payload = [];
    for (const [kind, obj] of objects) {
      if (kind === 'room') {
        payload.push({
          kind: 'room',
          x: obj.x - minX,
          y: obj.y - minY,
          w: obj.w,
          h: obj.h,
          label: obj.label,
          description: obj.description,
          style: obj.style,
          doors: this.doors
            .filter((door) => door.room_id === obj.id)
            .map((door) => ({ edge: door.edge, offset: door.offset })),
        });
      } else if (kind === 'segment') {
        payload.push({
          kind: 'segment',
          x: obj.x1 - minX,
          y: obj.y1 - minY,
          x2: obj.x2 - minX,
          y2: obj.y2 - minY,
          style: obj.style,
          doors: this.doors
            .filter((door) => door.segment_id === obj.id)
            .map((door) => ({ offset: door.offset })),
        });
      } else if (kind === 'zone') {
        payload.push({
          kind: 'zone',
          x: obj.x - minX,
          y: obj.y - minY,
          w: obj.w,
          h: obj.h,
          name: obj.name,
          description: obj.description,
        });
      } else if (kind === 'note') {
        payload.push({ kind: 'note', x: obj.x - minX, y: obj.y - minY, text: obj.text });
      } else if (kind === 'transition') {
        payload.push({
          kind: 'transition',
          x: obj.x - minX,
          y: obj.y - minY,
          w: obj.w,
          h: obj.h,
          target: obj.target,
          label: obj.label,
        });
      } else if (kind === 'location') {
        payload.push({
          kind: 'location',
          x: obj.x - minX,
          y: obj.y - minY,
          label: obj.label,
          description: obj.description,
          symbol: obj.symbol,
          labelPosition: obj.labelPosition,
        });
      }
    }
    return payload;
  }

  /** Recreate a copyObjects payload with its top-left corner at (x, y).
   * Returns the created [kind, id] targets. */
  pasteObjects(payload, x, y) {
    const created = [];
    for (const entry of payload) {
      if (entry.kind === 'room') {
        const room = this.addRoom(
          x + entry.x,
          y + entry.y,
          entry.w,
          entry.h,
          entry.label ?? '',
          entry.style ?? 'single',
        );
        room.description = entry.description ?? '';
        for (const door of entry.doors ?? []) {
          this.doors.push(new Door({ room_id: room.id, edge: door.edge, offset: door.offset }));
        }
        created.push(['room', room.id]);
      } else if (entry.kind === 'segment') {
        const segment = this.addSegment(
          x + entry.x,
          y + entry.y,
          x + entry.x2,
          y + entry.y2,
          entry.style ?? 'single',
        );
        for (const door of entry.doors ?? []) {
          this.doors.push(new Door({ segment_id: segment.id, offset: door.offset }));
        }
        created.push(['segment', segment.id]);
      } else if (entry.kind === 'note') {
        const note = this.addNote(x + entry.x, y + entry.y, entry.text ?? '');
        created.push(['note', note.id]);
      } else if (entry.kind === 'transition') {
        const spot = this.addTransition(
          x + entry.x,
          y + entry.y,
          entry.w,
          entry.h,
          entry.target ?? '',
          entry.label ?? '',
        );
        created.push(['transition', spot.id]);
      } else if (entry.kind === 'location') {
        const location = this.addLocation(
          x + entry.x,
          y + entry.y,
          entry.label ?? '',
          entry.symbol ?? '@',
          entry.labelPosition ?? 'above',
          entry.description ?? '',
        );
        created.push(['location', location.id]);
      } else {
        const zone = this.addZone(x + entry.x, y + entry.y, entry.w, entry.h, entry.name ?? '');
        zone.description = entry.description ?? '';
        created.push(['zone', zone.id]);
      }
    }
    return created;
  }

  /**
   * High-level copy for the clipboard, normalizing both objects and paint
   * against the single top-left-most point of the entire selection.
   * `selection` is `{ objects: [[kind, id], ...], paint: ["x,y", ...] }`.
   * Returns `{ objects: payload, paint: [{x, y, char}, ...] }`
   */
  copySelection(selection) {
    const objectTargets = selection.objects || [];
    const paintCoords = selection.paint || [];

    // 1. Gather all actual object instances to find their bounding box
    const objects = [];
    for (const [kind, objId] of objectTargets) {
      const obj = this.getObject(kind, objId);
      if (obj !== null) objects.push([kind, obj]);
    }

    // 2. Find the global minimum X and Y across BOTH objects and paint
    let minX = Infinity;
    let minY = Infinity;
    for (const [, obj] of objects) {
      minX = Math.min(minX, obj.x ?? obj.x1);
      minY = Math.min(minY, obj.y ?? obj.y1);
    }
    for (const p of paintCoords) {
      const [x, y] = p.split(',').map(Number);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
    }

    if (minX === Infinity) {
      // Nothing valid selected
      return { objects: [], paint: [] };
    }

    // 3. Delegate to copyObjects for the objects part, passing the shared min
    const origin = { x: minX, y: minY };
    const objectsPayload = this.copyObjects(objectTargets, origin);

    // 4. Normalize paint
    const paintPayload = [];
    for (const p of paintCoords) {
      const [x, y] = p.split(',').map(Number);
      const char = this.paintAt(x, y);
      if (char) {
        paintPayload.push({ x: x - minX, y: y - minY, char });
      }
    }

    return { objects: objectsPayload, paint: paintPayload };
  }

  /**
   * High-level paste for the clipboard.
   * `payload` is `{ objects: [...], paint: [...] }`.
   * `x, y` is the top-left origin to paste at.
   * Returns `{ objects: [[kind, id], ...], paint: ["x,y", ...] }`
   * representing what was just created, so the Editor can select it.
   */
  pasteSelection(payload, x, y) {
    const createdObjects = this.pasteObjects(payload.objects || [], x, y);

    const createdPaint = [];
    for (const p of payload.paint || []) {
      const px = x + p.x;
      const py = y + p.y;
      this.setPaint(px, py, p.char);
      createdPaint.push(`${px},${py}`);
    }

    return { objects: createdObjects, paint: createdPaint };
  }

  deleteRoom(roomId) {
    this.deleteObject('room', roomId);
  }

  roomAt(px, py) {
    return this.hitObject('room', px, py);
  }

  // ---------------------------------------------------------------- doors

  doorCell(door) {
    if (door.segment_id !== null) {
      const segment = this.getSegment(door.segment_id);
      if (segment === null) return null;
      return segment.cells()[door.offset] ?? null;
    }
    const room = this.getRoom(door.room_id);
    if (room === null) return null;
    return room.doorCell(door.edge, door.offset);
  }

  /** Remove the door at (x, y) if one is there, without placing a new one
   * on a bare wall cell (unlike toggleDoor) — used by the middle-click
   * "delete whatever's here" gesture, which should never *add* anything. */
  removeDoorAt(x, y) {
    for (const door of this.doors) {
      const cell = this.doorCell(door);
      if (cell !== null && cell[0] === x && cell[1] === y) {
        this.doors = this.doors.filter((d) => d !== door);
        this._touch();
        return true;
      }
    }
    return false;
  }

  /** Add a door on a room wall or a standalone wall segment at (x, y), or
   * remove the door already there. */
  toggleDoor(x, y) {
    if (this.removeDoorAt(x, y)) return true;
    for (const room of this.rooms) {
      const hit = room.edgeAt(x, y);
      if (hit !== null) {
        const [edge, offset] = hit;
        this.doors.push(new Door({ room_id: room.id, edge, offset }));
        this._touch();
        return true;
      }
    }
    for (const segment of this.segments) {
      const offset = segment.cells().findIndex(([cx, cy]) => cx === x && cy === y);
      if (offset !== -1) {
        this.doors.push(new Door({ segment_id: segment.id, offset }));
        this._touch();
        return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------- segments

  getSegment(segmentId) {
    return this.getObject('segment', segmentId);
  }

  addSegment(x1, y1, x2, y2, style = 'single') {
    if (x1 !== x2 && y1 !== y2) {
      throw new Error('Wall segments must be horizontal or vertical.');
    }
    let [a, b] = [
      [x1, y1],
      [x2, y2],
    ].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    [x1, y1] = a;
    [x2, y2] = b;
    const segment = new WallSegment({ id: this._newId(), x1, y1, x2, y2, style });
    this.segments.push(segment);
    this._growToFit(x2, y2);
    this._touch();
    return segment;
  }

  moveSegment(segmentId, dx, dy) {
    this.moveObject('segment', segmentId, dx, dy);
  }

  deleteSegment(segmentId) {
    this.deleteObject('segment', segmentId);
  }

  segmentAt(px, py) {
    return this.hitObject('segment', px, py);
  }

  // ---------------------------------------------------------------- notes

  getNote(noteId) {
    return this.getObject('note', noteId);
  }

  addNote(x, y, text) {
    const note = new TextNote({ id: this._newId(), x, y, text });
    this.notes.push(note);
    this._growToFit(note.right, note.bottom);
    this._touch();
    return note;
  }

  moveNote(noteId, dx, dy) {
    this.moveObject('note', noteId, dx, dy);
  }

  setNoteText(noteId, text) {
    const note = this.getNote(noteId);
    if (note !== null) {
      note.text = text;
      this._growToFit(note.right, note.bottom);
      this._touch();
    }
  }

  deleteNote(noteId) {
    this.deleteObject('note', noteId);
  }

  noteAt(px, py) {
    return this.hitObject('note', px, py);
  }

  // ------------------------------------------------------------ locations

  getLocation(locationId) {
    return this.getObject('location', locationId);
  }

  addLocation(x, y, label = '', symbol = '@', labelPosition = 'above', description = '') {
    const location = new Location({
      id: this._newId(),
      x,
      y,
      label,
      description,
      symbol,
      label_position: labelPosition,
    });
    this.locations.push(location);
    this._growToFit(location.right, location.bottom);
    this._touch();
    return location;
  }

  moveLocation(locationId, dx, dy) {
    this.moveObject('location', locationId, dx, dy);
  }

  setLocation(locationId, values = {}) {
    const location = this.getLocation(locationId);
    if (location === null) return;
    // Field updates normally contain every value, but tool-panel
    // controls and third-party callers can legitimately send a partial
    // object. Preserve every omitted value instead of allowing `undefined`
    // to break Location's code-point geometry/rendering invariants.
    if (typeof values.label === 'string') location.label = values.label;
    if (typeof values.description === 'string') location.description = values.description;
    if (typeof values.symbol === 'string' && codePoints(values.symbol).length === 1) {
      location.symbol = values.symbol;
    }
    if (values.labelPosition === 'above' || values.labelPosition === 'below') {
      location.labelPosition = values.labelPosition;
    }
    this._growToFit(location.right, location.bottom);
    this._touch();
  }

  deleteLocation(locationId) {
    this.deleteObject('location', locationId);
  }

  locationAt(px, py) {
    return this.hitObject('location', px, py);
  }

  // ---------------------------------------------------------- transitions

  getTransition(transitionId) {
    return this.getObject('transition', transitionId);
  }

  addTransition(x, y, w = 1, h = 1, target = '', label = '') {
    const spot = new Transition({
      id: this._newId(),
      x,
      y,
      w: Math.max(1, w),
      h: Math.max(1, h),
      target,
      label,
    });
    this.transitions.push(spot);
    this._growToFit(spot.right, spot.bottom);
    this._touch();
    return spot;
  }

  moveTransition(transitionId, dx, dy) {
    this.moveObject('transition', transitionId, dx, dy);
  }

  resizeTransition(transitionId, x, y, w, h) {
    const spot = this.getTransition(transitionId);
    if (spot === null) return;
    spot.x = Math.max(0, x);
    spot.y = Math.max(0, y);
    spot.w = Math.max(1, w);
    spot.h = Math.max(1, h);
    this._growToFit(spot.right, spot.bottom);
    this._touch();
  }

  setTransitionLink(transitionId, target, label) {
    const spot = this.getTransition(transitionId);
    if (spot !== null) {
      spot.target = target;
      spot.label = label;
      this._touch();
    }
  }

  deleteTransition(transitionId) {
    this.deleteObject('transition', transitionId);
  }

  transitionAt(px, py) {
    return this.hitObject('transition', px, py);
  }

  // ---------------------------------------------------------------- zones

  getZone(zoneId) {
    return this.getObject('zone', zoneId);
  }

  addZone(x, y, w = 1, h = 1, name = '') {
    const zone = new Zone({ id: this._newId(), x, y, w: Math.max(1, w), h: Math.max(1, h), name });
    this.zones.push(zone);
    this._growToFit(zone.right, zone.bottom);
    this._touch();
    return zone;
  }

  resizeZone(zoneId, x, y, w, h) {
    const zone = this.getZone(zoneId);
    if (zone === null) return;
    zone.x = Math.max(0, x);
    zone.y = Math.max(0, y);
    zone.w = Math.max(1, w);
    zone.h = Math.max(1, h);
    this._growToFit(zone.right, zone.bottom);
    this._touch();
  }

  setZoneName(zoneId, name) {
    const zone = this.getZone(zoneId);
    if (zone !== null) {
      zone.name = name;
      this._touch();
    }
  }

  setZoneDescription(zoneId, description) {
    const zone = this.getZone(zoneId);
    if (zone !== null) {
      zone.description = description;
      this._touch();
    }
  }

  /** The zone's section intro: first non-empty description among its rects
   * in reading order. */
  zoneDescription(name) {
    const sorted = [...this.zones].sort((a, b) => a.y - b.y || a.x - b.x);
    for (const zone of sorted) {
      if (zone.name === name && zone.description.trim()) return zone.description;
    }
    return '';
  }

  zoneAt(px, py) {
    return this.hitObject('zone', px, py);
  }

  /** The zone name whose area holds the room's center ("" if none). */
  zoneOfRoom(room) {
    const centerX = room.x + Math.floor(room.w / 2);
    const centerY = room.y + Math.floor(room.h / 2);
    const zone = this.zoneAt(centerX, centerY);
    return zone !== null ? zone.name : '';
  }

  // --------------------------------------------------------------- canvas

  _growToFit(x, y) {
    this.cols = Math.max(this.cols, x + 1);
    this.rows = Math.max(this.rows, y + 1);
  }

  /** Smallest [cols, rows] that fits every object, plus every painted
   * cell (paint has no RectBounds-style right/bottom of its own, so it
   * isn't in HIT_ORDER — its extent is read directly off its own keys). */
  contentExtent() {
    let cols = 1;
    let rows = 1;
    for (const kind of HIT_ORDER) {
      for (const obj of this._objects(kind)) {
        cols = Math.max(cols, obj.right + 1);
        rows = Math.max(rows, obj.bottom + 1);
      }
    }
    for (const key of this.paint.keys()) {
      const [x, y] = key.split(',').map(Number);
      cols = Math.max(cols, x + 1);
      rows = Math.max(rows, y + 1);
    }
    return [cols, rows];
  }

  setCanvasSize(cols, rows) {
    const [needCols, needRows] = this.contentExtent();
    this.cols = Math.max(cols, needCols);
    this.rows = Math.max(rows, needRows);
    this._touch();
  }

  // -------------------------------------------------------- serialization

  toDict() {
    return {
      name: this.name,
      cols: this.cols,
      rows: this.rows,
      overmap_col: this.overmapCol,
      overmap_row: this.overmapRow,
      rooms: this.rooms.map((room) => room.toDict()),
      doors: this.doors.map((door) => door.toDict()),
      segments: this.segments.map((segment) => segment.toDict()),
      notes: this.notes.map((note) => note.toDict()),
      locations: this.locations.map((location) => location.toDict()),
      transitions: this.transitions.map((spot) => spot.toDict()),
      zones: this.zones.map((zone) => zone.toDict()),
      paint: Array.from(this.paint, ([key, char]) => {
        const [x, y] = key.split(',').map(Number);
        return { x, y, char };
      }),
    };
  }

  static fromDict(data) {
    const plan = new FloorPlan({
      cols: Number(data.cols),
      rows: Number(data.rows),
      name: String(data.name ?? 'floor0'),
      overmapCol: 'overmap_col' in data ? Number(data.overmap_col) : null,
      overmapRow: 'overmap_row' in data ? Number(data.overmap_row) : null,
    });
    plan.rooms = (data.rooms ?? []).map((room) => new Room(room));
    plan.doors = (data.doors ?? []).map((door) => new Door(door));
    plan.segments = (data.segments ?? []).map((segment) => new WallSegment(segment));
    plan.notes = (data.notes ?? []).map((note) => new TextNote(note));
    plan.locations = (data.locations ?? []).map((location) => new Location(location));
    plan.transitions = (data.transitions ?? []).map((spot) => new Transition(spot));
    plan.zones = (data.zones ?? []).map((zone) => new Zone(zone));
    plan.paint = new Map((data.paint ?? []).map((entry) => [`${entry.x},${entry.y}`, entry.char]));
    const usedIds = [
      ...plan.rooms,
      ...plan.segments,
      ...plan.notes,
      ...plan.locations,
      ...plan.transitions,
      ...plan.zones,
    ].map((obj) => obj.id);
    plan._nextId = (usedIds.length ? Math.max(...usedIds) : 0) + 1;
    plan.setCanvasSize(plan.cols, plan.rows);
    return plan;
  }
}

export const DEFAULT_FONT_SIZE = 18;

// The web renderer's own knob, unrelated to fontSize above (which
// exists purely to round-trip the desktop app's JSON field — the web
// grid always renders at a fixed cellWidth/cellHeight, never derived
// from fontSize). glyphScale is the fraction of cellHeight used as the
// CSS font-size for every cell's glyph (walls, doors, room labels, free
// text alike) — box-drawing wall characters only visually connect
// across adjacent cells when the glyph is sized close to the cell
// itself, which varies by font/OS/browser, hence a per-project,
// user-tunable value rather than a hardcoded constant. 0.55 matches
// the fixed ratio this project shipped with before it became
// adjustable, so existing/loaded projects render unchanged by default.
export const DEFAULT_GLYPH_SCALE = 0.55;

export class Project {
  constructor({
    maps = [],
    active = '',
    fontSize = DEFAULT_FONT_SIZE,
    cellWidth = 13,
    cellHeight = 24,
    metersPerCell = null,
    showScale = false,
    glyphScale = DEFAULT_GLYPH_SCALE,
  } = {}) {
    this.maps = maps;
    this.active = active;
    this.fontSize = fontSize;
    this.cellWidth = cellWidth;
    this.cellHeight = cellHeight;
    this.metersPerCell = metersPerCell;
    this.showScale = showScale;
    this.glyphScale = glyphScale;
  }

  static new(cols = 80, rows = 24, name = 'floor0') {
    return new Project({ maps: [new FloorPlan({ cols, rows, name })], active: name });
  }

  static fromPlan(plan) {
    return new Project({ maps: [plan], active: plan.name });
  }

  get activeMap() {
    return this.getMap(this.active) ?? this.maps[0];
  }

  getMap(name) {
    return this.maps.find((plan) => plan.name === name) ?? null;
  }

  mapNames() {
    return this.maps.map((plan) => plan.name);
  }

  mapAtOvermapCell(col, row) {
    return this.maps.find((plan) => plan.overmapCol === col && plan.overmapRow === row) ?? null;
  }

  isOvermapCellFree(col, row, { exceptName = null } = {}) {
    const occupant = this.mapAtOvermapCell(col, row);
    return occupant === null || occupant.name === exceptName;
  }

  /** -> boolean. false (no mutation) for an unknown map, an occupied
   * destination, or an out-of-domain position — validated here
   * independently of project-codec.js's own load-time check (the same
   * defense-in-depth principle applyGridSettings already applies for
   * cell dimensions). */
  moveMap(name, col, row) {
    if (
      !Number.isSafeInteger(col) ||
      !Number.isSafeInteger(row) ||
      Math.abs(col) > OVERMAP_COORD_CAP ||
      Math.abs(row) > OVERMAP_COORD_CAP
    ) {
      return false;
    }
    const plan = this.getMap(name);
    if (plan === null) return false;
    if (!this.isOvermapCellFree(col, row, { exceptName: name })) return false;
    plan.overmapCol = col;
    plan.overmapRow = row;
    return true;
  }

  /** -> boolean. Exchanges two existing maps' overmap positions directly,
   * bypassing moveMap's own per-call occupancy check — which would
   * otherwise always reject swapping onto B's cell, since B still
   * occupies it until this finishes. Safe unconditionally: both
   * positions were already valid and distinct, so exchanging them
   * can't produce a collision. */
  swapMaps(nameA, nameB) {
    const a = this.getMap(nameA);
    const b = this.getMap(nameB);
    if (a === null || b === null || a === b) return false;
    const col = a.overmapCol;
    const row = a.overmapRow;
    a.overmapCol = b.overmapCol;
    a.overmapRow = b.overmapRow;
    b.overmapCol = col;
    b.overmapRow = row;
    return true;
  }

  addMap(name, cols = 80, rows = 24, { overmapCol, overmapRow } = {}) {
    if (this.getMap(name) !== null) {
      throw new Error(`A map named ${JSON.stringify(name)} already exists.`);
    }
    let col = overmapCol;
    let row = overmapRow;
    if (col === undefined || row === undefined) {
      col = 0;
      row = 0;
      while (!this.isOvermapCellFree(col, row)) {
        col += 1;
        if (col > OVERMAP_COORD_CAP) {
          throw new Error('No free overmap position is available along row zero.');
        }
      }
    } else {
      if (
        !Number.isSafeInteger(col) ||
        !Number.isSafeInteger(row) ||
        Math.abs(col) > OVERMAP_COORD_CAP ||
        Math.abs(row) > OVERMAP_COORD_CAP
      ) {
        throw new Error(`Overmap position (${col}, ${row}) is out of range.`);
      }
      if (!this.isOvermapCellFree(col, row)) {
        throw new Error(`Overmap cell (${col}, ${row}) is already occupied.`);
      }
    }
    const plan = new FloorPlan({ cols, rows, name, overmapCol: col, overmapRow: row });
    this.maps.push(plan);
    return plan;
  }

  removeMap(name) {
    if (this.maps.length <= 1) {
      throw new Error('A project needs at least one map.');
    }
    this.maps = this.maps.filter((plan) => plan.name !== name);
    for (const plan of this.maps) {
      for (const spot of plan.transitions) {
        if (spot.target === name) spot.target = '';
      }
    }
    if (this.active === name) {
      this.active = this.maps[0].name;
    }
  }

  renameMap(oldName, newName) {
    if (oldName === newName) return;
    if (this.getMap(newName) !== null) {
      throw new Error(`A map named ${JSON.stringify(newName)} already exists.`);
    }
    const plan = this.getMap(oldName);
    if (plan === null) return;
    plan.name = newName;
    if (this.active === oldName) this.active = newName;
    for (const other of this.maps) {
      for (const spot of other.transitions) {
        if (spot.target === oldName) spot.target = newName;
      }
    }
  }

  switch(name) {
    if (this.getMap(name) === null) return false;
    this.active = name;
    return true;
  }

  _switchBy(step) {
    const names = this.mapNames();
    const index = names.indexOf(this.activeMap.name);
    const next = (((index + step) % names.length) + names.length) % names.length;
    this.active = names[next];
  }

  switchNext() {
    this._switchBy(1);
  }

  switchPrev() {
    this._switchBy(-1);
  }

  toDict() {
    return {
      font_size: this.fontSize,
      active: this.active,
      maps: this.maps.map((plan) => plan.toDict()),
      cell_width: this.cellWidth,
      cell_height: this.cellHeight,
      meters_per_cell: this.metersPerCell,
      show_scale: this.showScale,
      glyph_scale: this.glyphScale,
    };
  }

  static fromDict(data) {
    let maps = (data.maps ?? []).map((entry) => FloorPlan.fromDict(entry));
    if (maps.length === 0) maps = [new FloorPlan()];

    // Overmap position migration: preserve every complete, explicit
    // position; assign every unpositioned map (overmapCol === null, per
    // FloorPlan.fromDict's "absent in file" signal) to the first free
    // cell along row zero, in list order. project-codec.js has already
    // validated uniqueness/domain by this point — the check below is
    // defensive, for the case fromDict is called directly with
    // unvalidated data (a plain Error, not ProjectFormatError, matching
    // removeMap's/addRoom's existing convention — model.js has zero
    // imports and cannot throw a project-codec.js class).
    const occupied = new Set();
    for (const plan of maps) {
      if (plan.overmapCol !== null) {
        const key = `${plan.overmapCol},${plan.overmapRow}`;
        if (occupied.has(key)) {
          throw new Error(
            `Two maps both declare overmap position (${plan.overmapCol}, ${plan.overmapRow}).`,
          );
        }
        occupied.add(key);
      }
    }
    let nextCol = 0;
    for (const plan of maps) {
      if (plan.overmapCol !== null) continue;
      while (occupied.has(`${nextCol},0`)) nextCol += 1;
      plan.overmapCol = nextCol;
      plan.overmapRow = 0;
      occupied.add(`${nextCol},0`);
    }

    // A hand-edited or externally-generated file could declare
    // show_scale: true with meters_per_cell: null — an internally
    // inconsistent state ("show a scale that doesn't exist"). Normalized
    // here at load time, the same way applyGridSettings normalizes it at
    // edit time (Task 2) — not rejected, since it's not malformed JSON,
    // just a combination that shouldn't persist.
    const metersPerCell = data.meters_per_cell ?? null;
    const project = new Project({
      maps,
      active: String(data.active ?? maps[0].name),
      fontSize: Number(data.font_size ?? DEFAULT_FONT_SIZE),
      cellWidth: Number(data.cell_width ?? 13),
      cellHeight: Number(data.cell_height ?? 24),
      metersPerCell,
      showScale: Boolean(data.show_scale ?? false) && metersPerCell !== null,
      glyphScale: Number(data.glyph_scale ?? DEFAULT_GLYPH_SCALE),
    });
    if (project.getMap(project.active) === null) {
      project.active = maps[0].name;
    }
    return project;
  }
}
