import { describe, it, expect } from 'vitest';
import {
  FloorPlan,
  Project,
  splitLabel,
  joinLabel,
  OVERMAP_COORD_CAP,
  transitionTargetStatus,
} from '../src/model.js';

describe('label split/join', () => {
  it('splits id and name', () => {
    expect(splitLabel('(WW1)\nFORGE\nHALL')).toEqual(['WW1', 'FORGE\nHALL']);
  });
  it('splits name only', () => {
    expect(splitLabel('WEST GALLERY')).toEqual(['', 'WEST GALLERY']);
  });
  it('splits id only', () => {
    expect(splitLabel('(E)')).toEqual(['E', '']);
  });
  it('splits empty', () => {
    expect(splitLabel('')).toEqual(['', '']);
  });
  it('joins id and name', () => {
    expect(joinLabel('A', 'LIVING ROOM')).toBe('(A)\nLIVING ROOM');
  });
  it('joins name only', () => {
    expect(joinLabel('', 'FOYER')).toBe('FOYER');
  });
  it('joins strips id whitespace', () => {
    expect(joinLabel('  B ', 'HALL')).toBe('(B)\nHALL');
  });
  it('joins empty', () => {
    expect(joinLabel('', '')).toBe('');
  });
  it('round-trips a multiline name', () => {
    const label = '(D)\nDINING HALL\n(seats thirty)';
    const [ident, name] = splitLabel(label);
    expect(joinLabel(ident, name)).toBe(label);
  });

  it('handles an astral character (emoji) as the id, matching Python exactly', () => {
    // Verified directly: Python's split_label('(🏰)\nCASTLE') returns
    // ('🏰', 'CASTLE'). Naive UTF-16 slicing (`first.slice(1, -1)` on the
    // raw string) would risk cutting into 🏰's surrogate pair; code-point
    // slicing avoids that.
    const label = '(🏰)\nCASTLE';
    expect(splitLabel(label)).toEqual(['🏰', 'CASTLE']);
    expect(joinLabel('🏰', 'CASTLE')).toBe(label);
  });
});

function makePlan(cols = 30, rows = 15) {
  return new FloorPlan({ cols, rows });
}

describe('room creation', () => {
  it('stores geometry and label', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 10, 5, '(A)\nHALL');
    expect([room.x, room.y, room.w, room.h]).toEqual([2, 1, 10, 5]);
    expect(room.label).toBe('(A)\nHALL');
    expect(plan.rooms).toEqual([room]);
  });

  it('rejects too-small rooms', () => {
    const plan = makePlan();
    expect(() => plan.addRoom(0, 0, 2, 5)).toThrow();
    expect(() => plan.addRoom(0, 0, 5, 2)).toThrow();
  });

  it('assigns unique ids', () => {
    const plan = makePlan();
    const a = plan.addRoom(0, 0, 4, 4);
    const b = plan.addRoom(10, 0, 4, 4);
    expect(a.id).not.toBe(b.id);
  });

  it('grows the canvas', () => {
    const plan = makePlan(10, 5);
    plan.addRoom(8, 3, 6, 4);
    expect(plan.cols).toBeGreaterThanOrEqual(14);
    expect(plan.rows).toBeGreaterThanOrEqual(7);
  });

  it('defaults to a single-line style', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 10, 5);
    expect(room.style).toBe('single');
  });

  it('accepts an explicit double-line style', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 10, 5, '', 'double');
    expect(room.style).toBe('double');
  });
});

describe('room move/resize', () => {
  it('translates on move', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 7, 4);
    plan.moveRoom(room.id, 3, 2);
    expect([room.x, room.y]).toEqual([5, 3]);
  });

  it('clamps at origin', () => {
    const plan = makePlan();
    const room = plan.addRoom(1, 1, 7, 4);
    plan.moveRoom(room.id, -5, -5);
    expect([room.x, room.y]).toEqual([0, 0]);
  });

  it('grows the canvas on move', () => {
    const plan = makePlan(20, 10);
    const room = plan.addRoom(0, 0, 7, 4);
    plan.moveRoom(room.id, 16, 0);
    expect(room.x).toBe(16);
    expect(plan.cols).toBeGreaterThanOrEqual(23);
  });

  it('updates geometry on resize', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 7, 4);
    plan.resizeRoom(room.id, 2, 1, 12, 6);
    expect([room.x, room.y, room.w, room.h]).toEqual([2, 1, 12, 6]);
  });

  it('clamps to the minimum size on resize', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 7, 4);
    plan.resizeRoom(room.id, 2, 1, 1, 1);
    expect([room.w, room.h]).toEqual([3, 3]);
  });

  it('removes the room and its doors on delete', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 10, 5);
    plan.toggleDoor(3, 0);
    plan.deleteRoom(room.id);
    expect(plan.rooms).toEqual([]);
    expect(plan.doors).toEqual([]);
  });

  it('can redraw an existing room with a different line style', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 10, 5);
    plan.setRoomStyle(room.id, 'double');
    expect(room.style).toBe('double');
    plan.setRoomStyle(room.id, 'invalid');
    expect(room.style).toBe('double');
  });
});

describe('doors', () => {
  it('toggles on the top edge', () => {
    const plan = makePlan();
    plan.addRoom(2, 1, 10, 4);
    expect(plan.toggleDoor(5, 1)).toBe(true);
    expect(plan.doors.length).toBe(1);
    const door = plan.doors[0];
    expect(door.edge).toBe('top');
    expect(door.offset).toBe(3);
    expect(plan.doorCell(door)).toEqual([5, 1]);
  });

  it('toggles on the left edge', () => {
    const plan = makePlan();
    plan.addRoom(2, 1, 10, 4);
    expect(plan.toggleDoor(2, 3)).toBe(true);
    const door = plan.doors[0];
    expect(door.edge).toBe('left');
    expect(plan.doorCell(door)).toEqual([2, 3]);
  });

  it('removes the door on a second toggle', () => {
    const plan = makePlan();
    plan.addRoom(2, 1, 10, 4);
    plan.toggleDoor(5, 1);
    expect(plan.toggleDoor(5, 1)).toBe(true);
    expect(plan.doors).toEqual([]);
  });

  it('rejects an interior cell', () => {
    const plan = makePlan();
    plan.addRoom(2, 1, 10, 4);
    expect(plan.toggleDoor(5, 2)).toBe(false);
    expect(plan.doors).toEqual([]);
  });

  it('rejects a corner cell', () => {
    const plan = makePlan();
    plan.addRoom(2, 1, 10, 4);
    expect(plan.toggleDoor(2, 1)).toBe(false);
    expect(plan.doors).toEqual([]);
  });

  it('follows the room on move', () => {
    const plan = makePlan();
    const room = plan.addRoom(2, 1, 10, 4);
    plan.toggleDoor(5, 1);
    plan.moveRoom(room.id, 1, 2);
    expect(plan.doorCell(plan.doors[0])).toEqual([6, 3]);
  });

  it('clamps its offset on resize', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 10, 4);
    plan.toggleDoor(7, 0);
    plan.resizeRoom(room.id, 0, 0, 5, 4);
    const door = plan.doors[0];
    expect(door.offset).toBe(3);
    expect(plan.doorCell(door)).toEqual([3, 0]);
  });

  it('toggles on a standalone wall segment, not just room walls', () => {
    const plan = makePlan();
    const seg = plan.addSegment(2, 5, 8, 5);
    expect(plan.toggleDoor(5, 5)).toBe(true);
    expect(plan.doors.length).toBe(1);
    const door = plan.doors[0];
    expect(door.segment_id).toBe(seg.id);
    expect(door.room_id).toBeNull();
    expect(door.edge).toBeNull();
    expect(door.offset).toBe(3); // 5 - 2, the segment's 4th cell
    expect(plan.doorCell(door)).toEqual([5, 5]);
  });

  it('toggles at either endpoint of a wall segment', () => {
    const plan = makePlan();
    plan.addSegment(2, 5, 8, 5);
    expect(plan.toggleDoor(2, 5)).toBe(true);
    expect(plan.doorCell(plan.doors[0])).toEqual([2, 5]);
    plan.toggleDoor(2, 5);
    expect(plan.toggleDoor(8, 5)).toBe(true);
  });

  it('removes a wall-segment door on a second toggle', () => {
    const plan = makePlan();
    plan.addSegment(2, 5, 8, 5);
    plan.toggleDoor(5, 5);
    expect(plan.toggleDoor(5, 5)).toBe(true);
    expect(plan.doors).toEqual([]);
  });

  it('rejects a cell that is not on any room wall or standalone wall', () => {
    const plan = makePlan();
    plan.addSegment(2, 5, 8, 5);
    expect(plan.toggleDoor(5, 6)).toBe(false); // off the wall entirely
    expect(plan.doors).toEqual([]);
  });

  it('a wall-segment door follows the segment on move', () => {
    const plan = makePlan();
    const seg = plan.addSegment(2, 5, 8, 5);
    plan.toggleDoor(5, 5);
    plan.moveSegment(seg.id, 3, 2);
    expect(plan.doorCell(plan.doors[0])).toEqual([8, 7]);
  });

  it('removes the segment and its door on delete', () => {
    const plan = makePlan();
    const seg = plan.addSegment(2, 5, 8, 5);
    plan.toggleDoor(5, 5);
    plan.deleteSegment(seg.id);
    expect(plan.segments).toEqual([]);
    expect(plan.doors).toEqual([]);
  });

  it('doorCell returns null for a door whose segment no longer exists', () => {
    const plan = makePlan();
    plan.addSegment(2, 5, 8, 5);
    plan.toggleDoor(5, 5);
    const door = plan.doors[0];
    plan.segments = [];
    expect(plan.doorCell(door)).toBeNull();
  });

  describe('removeDoorAt', () => {
    it('removes a door on a room wall, unlike toggleDoor never adding one', () => {
      const plan = makePlan();
      plan.addRoom(2, 1, 10, 4);
      plan.toggleDoor(5, 1);
      expect(plan.removeDoorAt(5, 1)).toBe(true);
      expect(plan.doors).toEqual([]);
    });

    it('removes a door on a standalone wall segment', () => {
      const plan = makePlan();
      plan.addSegment(2, 5, 8, 5);
      plan.toggleDoor(5, 5);
      expect(plan.removeDoorAt(5, 5)).toBe(true);
      expect(plan.doors).toEqual([]);
    });

    it('returns false and adds nothing on a bare wall cell', () => {
      const plan = makePlan();
      plan.addRoom(2, 1, 10, 4);
      expect(plan.removeDoorAt(5, 1)).toBe(false);
      expect(plan.doors).toEqual([]);
    });

    it('returns false on open floor', () => {
      const plan = makePlan();
      plan.addRoom(2, 1, 10, 4);
      expect(plan.removeDoorAt(5, 2)).toBe(false);
      expect(plan.doors).toEqual([]);
    });
  });
});

describe('copy/paste', () => {
  function buildPlan() {
    const plan = makePlan(40, 20);
    const a = plan.addRoom(2, 2, 8, 5, '(A)\nHALL');
    const b = plan.addRoom(9, 2, 6, 5, '(B)\nSIDE');
    plan.toggleDoor(9, 4); // on the shared wall
    return [plan, a, b];
  }

  it('normalizes to the group origin', () => {
    const [plan, a, b] = buildPlan();
    const payload = plan.copyObjects([
      ['room', a.id],
      ['room', b.id],
    ]);
    const origins = payload.map((entry) => [entry.x, entry.y]).sort((p, q) => p[0] - q[0]);
    expect(origins).toEqual([
      [0, 0],
      [7, 0],
    ]);
  });

  it('survives copy/paste and serialization', () => {
    const [plan, a] = buildPlan();
    plan.setRoomDescription(a.id, "Hearth, sofa, window.\nMargaret's chair.");
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.getRoom(a.id).description).toBe("Hearth, sofa, window.\nMargaret's chair.");
    const pasted = plan.pasteObjects(plan.copyObjects([['room', a.id]]), 20, 10);
    const room = plan.getObject(...pasted[0]);
    expect(room.description).toBe("Hearth, sofa, window.\nMargaret's chair.");
  });

  it('recreates layout, labels, and doors', () => {
    const [plan, a, b] = buildPlan();
    const payload = plan.copyObjects([
      ['room', a.id],
      ['room', b.id],
    ]);
    const created = plan.pasteObjects(payload, 20, 10);
    expect(created.length).toBe(2);
    const rooms = created.map((target) => plan.getObject(...target));
    const byLabel = Object.fromEntries(rooms.map((room) => [room.label, room]));
    const hall = byLabel['(A)\nHALL'];
    const side = byLabel['(B)\nSIDE'];
    expect([hall.x, hall.y]).toEqual([20, 10]);
    expect([side.x, side.y]).toEqual([27, 10]);
    const newIds = new Set(rooms.map((room) => room.id));
    expect(newIds.has(a.id) || newIds.has(b.id)).toBe(false);
    const pastedDoors = plan.doors.filter((door) => newIds.has(door.room_id));
    expect(pastedDoors.length).toBe(1);
  });

  it('copies and pastes walls alongside rooms', () => {
    const [plan, a] = buildPlan();
    const wall = plan.addSegment(2, 10, 9, 10); // below room A
    const payload = plan.copyObjects([
      ['room', a.id],
      ['segment', wall.id],
    ]);
    const created = plan.pasteObjects(payload, 20, 0);
    const kinds = created.map(([kind]) => kind).sort();
    expect(kinds).toEqual(['room', 'segment']);
    const pastedWall = plan.getObject(...created.find(([kind]) => kind === 'segment'));
    const pastedRoom = plan.getObject(...created.find(([kind]) => kind === 'room'));
    expect(pastedRoom.y + 8).toBe(pastedWall.y1);
    expect(pastedWall.x2 - pastedWall.x1).toBe(7);
    expect(pastedWall.y1).toBe(pastedWall.y2);
  });

  it('preserves room and wall style across copy/paste', () => {
    const [plan] = buildPlan();
    const doubleRoom = plan.addRoom(2, 10, 6, 4, '', 'double');
    const doubleWall = plan.addSegment(2, 16, 8, 16, 'double');
    const payload = plan.copyObjects([
      ['room', doubleRoom.id],
      ['segment', doubleWall.id],
    ]);
    const created = plan.pasteObjects(payload, 20, 0);
    const pastedRoom = plan.getObject(...created.find(([kind]) => kind === 'room'));
    const pastedWall = plan.getObject(...created.find(([kind]) => kind === 'segment'));
    expect(pastedRoom.style).toBe('double');
    expect(pastedWall.style).toBe('double');
  });

  it('copies and pastes a wall-segment door alongside the wall', () => {
    const [plan] = buildPlan();
    const wall = plan.addSegment(2, 10, 9, 10);
    plan.toggleDoor(5, 10);
    const payload = plan.copyObjects([['segment', wall.id]]);
    const created = plan.pasteObjects(payload, 20, 0);
    const pastedWall = plan.getObject(...created[0]);
    const doors = plan.doors.filter((door) => door.segment_id === pastedWall.id);
    expect(doors.length).toBe(1);
    expect(plan.doorCell(doors[0])).toEqual([23, 0]); // same relative offset (3 cells in)
  });

  it('is plain data usable on another map', () => {
    const [plan, a] = buildPlan();
    const payload = plan.copyObjects([['room', a.id]]);
    const other = makePlan();
    const created = other.pasteObjects(payload, 1, 1);
    const room = other.getObject(...created[0]);
    expect(room.label).toBe('(A)\nHALL');
    expect([room.x, room.y]).toEqual([1, 1]);
  });

  it('copy of nothing is empty', () => {
    const [plan] = buildPlan();
    expect(plan.copyObjects([])).toEqual([]);
    expect(plan.pasteObjects([], 0, 0)).toEqual([]);
  });

  it('copies and pastes a note', () => {
    const [plan] = buildPlan();
    const note = plan.addNote(1, 15, 'hello\nworld');
    const payload = plan.copyObjects([['note', note.id]]);
    const created = plan.pasteObjects(payload, 20, 0);
    const pasted = plan.getObject(...created[0]);
    expect(pasted.text).toBe('hello\nworld');
    expect([pasted.x, pasted.y]).toEqual([20, 0]);
  });

  it('copies and pastes a transition', () => {
    const [plan] = buildPlan();
    const spot = plan.addTransition(2, 15, 3, 2, 'garden', 'side door');
    const payload = plan.copyObjects([['transition', spot.id]]);
    const created = plan.pasteObjects(payload, 20, 0);
    const pasted = plan.getObject(...created[0]);
    expect([pasted.x, pasted.y, pasted.w, pasted.h]).toEqual([20, 0, 3, 2]);
    expect(pasted.target).toBe('garden');
    expect(pasted.label).toBe('side door');
  });

  it('copies and pastes a location', () => {
    const [plan] = buildPlan();
    const loc = plan.addLocation(3, 15, 'Shrine', '@', 'below', 'An old shrine.');
    const payload = plan.copyObjects([['location', loc.id]]);
    const created = plan.pasteObjects(payload, 20, 0);
    const pasted = plan.getObject(...created[0]);
    expect([pasted.x, pasted.y]).toEqual([20, 0]);
    expect(pasted.label).toBe('Shrine');
    expect(pasted.symbol).toBe('@');
    expect(pasted.labelPosition).toBe('below');
    expect(pasted.description).toBe('An old shrine.');
  });

  it('accepts an explicit origin instead of self-computing one', () => {
    const [plan, a] = buildPlan();
    const room = plan.getRoom(a.id); // at (2, 2) per buildPlan()
    const payload = plan.copyObjects([['room', room.id]], { x: 0, y: 0 });
    expect([payload[0].x, payload[0].y]).toEqual([2, 2]); // relative to (0,0), not its own min
  });
});

describe('copySelection/pasteSelection (objects + paint, one shared origin)', () => {
  it('copies a room and nearby paint together, normalized to one origin', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const room = plan.addRoom(5, 5, 4, 4);
    plan.setPaint(10, 6, '~'); // 5 cells right of the room's own left edge
    const payload = plan.copySelection({
      objects: [['room', room.id]],
      doors: [],
      paint: ['10,6'],
    });
    expect(payload.objects[0].x).toBe(0); // room is the leftmost/topmost thing
    expect(payload.objects[0].y).toBe(0);
    expect(payload.paint).toEqual([{ x: 5, y: 1, char: '~' }]);
  });

  it('normalizes against the leftmost/topmost point across BOTH objects and paint, not just objects', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const room = plan.addRoom(5, 5, 4, 4);
    plan.setPaint(1, 1, '~'); // above-and-left of the room — becomes the new origin
    const payload = plan.copySelection({
      objects: [['room', room.id]],
      doors: [],
      paint: ['1,1'],
    });
    expect(payload.paint).toEqual([{ x: 0, y: 0, char: '~' }]);
    expect(payload.objects[0].x).toBe(4); // room.x(5) - origin.x(1)
    expect(payload.objects[0].y).toBe(4);
  });

  it('ignores the doors field entirely — never present in the payload', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const room = plan.addRoom(5, 5, 4, 4);
    plan.toggleDoor(5, 6);
    const payload = plan.copySelection({ objects: [['room', room.id]], doors: ['5,6'], paint: [] });
    expect(payload.objects[0].doors.length).toBe(1); // still rides along with its room, as before
    expect(payload).not.toHaveProperty('doors');
  });

  it('round-trips through pasteSelection at a new position', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const room = plan.addRoom(0, 0, 4, 4, 'Hall');
    plan.setPaint(4, 1, '~');
    const payload = plan.copySelection({
      objects: [['room', room.id]],
      doors: [],
      paint: ['4,1'],
    });
    const result = plan.pasteSelection(payload, 10, 10);
    expect(result.objects.length).toBe(1);
    const pastedRoom = plan.getObject(...result.objects[0]);
    expect([pastedRoom.x, pastedRoom.y]).toEqual([10, 10]);
    expect(pastedRoom.label).toBe('Hall');
    expect(result.paint).toEqual(['14,11']);
    expect(plan.paintAt(14, 11)).toBe('~');
  });

  it('returns empty results for an empty selection', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    expect(plan.copySelection({ objects: [], doors: [], paint: [] })).toEqual({
      objects: [],
      paint: [],
    });
    expect(plan.pasteSelection({ objects: [], paint: [] }, 0, 0)).toEqual({
      objects: [],
      paint: [],
    });
  });
});

describe('segments and notes', () => {
  it('adds and moves a segment', () => {
    const plan = makePlan();
    const seg = plan.addSegment(5, 5, 5, 9);
    plan.moveSegment(seg.id, 2, -1);
    expect([seg.x1, seg.y1, seg.x2, seg.y2]).toEqual([7, 4, 7, 8]);
  });

  it('defaults to a single-line style, and accepts an explicit double one', () => {
    const plan = makePlan();
    const single = plan.addSegment(1, 1, 5, 1);
    expect(single.style).toBe('single');
    const double = plan.addSegment(1, 2, 5, 2, 'double');
    expect(double.style).toBe('double');
  });

  it('clamps a segment at the origin', () => {
    const plan = makePlan();
    const seg = plan.addSegment(1, 0, 4, 0);
    plan.moveSegment(seg.id, -5, -5);
    expect([seg.x1, seg.y1]).toEqual([0, 0]);
  });

  it('adds and moves a note', () => {
    const plan = makePlan();
    const note = plan.addNote(3, 2, 'NORTH');
    plan.moveNote(note.id, 1, 1);
    expect([note.x, note.y]).toEqual([4, 3]);
  });

  it('deletes a segment and a note', () => {
    const plan = makePlan();
    const seg = plan.addSegment(0, 0, 3, 0);
    const note = plan.addNote(1, 1, 'X');
    plan.deleteSegment(seg.id);
    plan.deleteNote(note.id);
    expect(plan.segments).toEqual([]);
    expect(plan.notes).toEqual([]);
  });
});

describe('hit testing', () => {
  it('prefers the smallest room', () => {
    const plan = makePlan();
    const outer = plan.addRoom(0, 0, 20, 10);
    const inner = plan.addRoom(2, 2, 5, 4);
    expect(plan.roomAt(3, 3).id).toBe(inner.id);
    expect(plan.roomAt(10, 5).id).toBe(outer.id);
    expect(plan.roomAt(25, 12)).toBeNull();
  });

  it('covers every line of a note', () => {
    const plan = makePlan();
    const note = plan.addNote(2, 1, 'AB\nLONGER');
    expect(plan.noteAt(3, 1).id).toBe(note.id);
    expect(plan.noteAt(7, 2).id).toBe(note.id);
    expect(plan.noteAt(7, 1)).toBeNull();
  });

  it('hits cells on a segment path', () => {
    const plan = makePlan();
    const seg = plan.addSegment(2, 3, 6, 3);
    expect(plan.segmentAt(4, 3).id).toBe(seg.id);
    expect(plan.segmentAt(4, 4)).toBeNull();
  });
});

describe('transitions', () => {
  it('adds and hit-tests a transition', () => {
    const plan = makePlan();
    const spot = plan.addTransition(4, 5, 1, 1, 'floor1', 'stairs up');
    expect([spot.x, spot.y, spot.target, spot.label]).toEqual([4, 5, 'floor1', 'stairs up']);
    expect([spot.w, spot.h]).toEqual([1, 1]);
    expect(plan.transitionAt(4, 5).id).toBe(spot.id);
    expect(plan.transitionAt(4, 6)).toBeNull();
  });

  it('covers every tile of an area transition', () => {
    const plan = makePlan();
    const spot = plan.addTransition(4, 5, 3, 2, 'floor1');
    for (let x = 4; x < 7; x++) {
      for (let y = 5; y < 7; y++) {
        expect(plan.transitionAt(x, y).id).toBe(spot.id);
      }
    }
    expect(plan.transitionAt(7, 5)).toBeNull();
    expect(plan.transitionAt(4, 7)).toBeNull();
  });

  it('clamps to the minimum and grows on resize', () => {
    const plan = makePlan(10, 10);
    const spot = plan.addTransition(2, 2, 3, 3);
    plan.resizeTransition(spot.id, 2, 2, 0, 0);
    expect([spot.w, spot.h]).toEqual([1, 1]);
    plan.resizeTransition(spot.id, 2, 2, 12, 4);
    expect([spot.w, spot.h]).toEqual([12, 4]);
    expect(plan.cols).toBeGreaterThanOrEqual(14);
  });

  it('defaults to a single tile when w/h are missing', () => {
    // Projects saved before areas existed have no w/h keys.
    const plan = makePlan();
    plan.addTransition(3, 3, 1, 1, 'floor1');
    const data = plan.toDict();
    for (const spot of data.transitions) {
      delete spot.w;
      delete spot.h;
    }
    const clone = FloorPlan.fromDict(data);
    expect([clone.transitions[0].w, clone.transitions[0].h]).toEqual([1, 1]);
  });

  it('clamps and grows on move', () => {
    const plan = makePlan(10, 10);
    const spot = plan.addTransition(1, 1, 1, 1, 'garden');
    plan.moveTransition(spot.id, -5, 20);
    expect([spot.x, spot.y]).toEqual([0, 21]);
    expect(plan.rows).toBeGreaterThanOrEqual(22);
  });

  it('deletes a transition', () => {
    const plan = makePlan();
    const spot = plan.addTransition(2, 2, 1, 1, 'floor1');
    plan.deleteTransition(spot.id);
    expect(plan.transitions).toEqual([]);
  });

  it('survives serialization', () => {
    const plan = makePlan();
    plan.addTransition(3, 3, 1, 1, 'floor1', 'stairs');
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.toDict()).toEqual(plan.toDict());
    expect(clone.transitions[0].target).toBe('floor1');
  });
});

describe('Project', () => {
  function makeProject() {
    const project = Project.new(30, 15, 'floor0');
    project.addMap('floor1', 20, 10);
    return project;
  }

  it('a new project has one active map', () => {
    const project = Project.new(30, 15, 'floor0');
    expect(project.maps.length).toBe(1);
    expect(project.active).toBe('floor0');
    expect(project.activeMap.name).toBe('floor0');
  });

  it('rejects duplicate map names', () => {
    const project = makeProject();
    expect(() => project.addMap('floor1')).toThrow();
  });

  it('cycles next/prev', () => {
    const project = makeProject();
    project.switchNext();
    expect(project.active).toBe('floor1');
    project.switchNext();
    expect(project.active).toBe('floor0');
    project.switchPrev();
    expect(project.active).toBe('floor1');
  });

  it('removing a map switches away and keeps the last one', () => {
    const project = makeProject();
    project.switch('floor1');
    project.removeMap('floor1');
    expect(project.active).toBe('floor0');
    expect(() => project.removeMap('floor0')).toThrow();
  });

  it('renaming a map updates the active name and transition targets', () => {
    const project = makeProject();
    project.getMap('floor0').addTransition(2, 2, 1, 1, 'floor1', 'stairs');
    project.switch('floor1');
    project.renameMap('floor1', 'cellar');
    expect(project.active).toBe('cellar');
    expect(project.getMap('floor1')).toBeNull();
    expect(project.getMap('floor0').transitions[0].target).toBe('cellar');
  });

  it('active map falls back to the first', () => {
    const project = makeProject();
    project.active = 'missing';
    expect(project.activeMap.name).toBe('floor0');
  });

  it('round-trips preserving everything', () => {
    const project = makeProject();
    project.fontSize = 22;
    project.getMap('floor0').addTransition(1, 1, 1, 1, 'floor1');
    project.getMap('floor0').addRoom(0, 0, 5, 4, '(A)\nHALL');
    project.switch('floor1');
    const clone = Project.fromDict(project.toDict());
    expect(clone.toDict()).toEqual(project.toDict());
    expect(clone.fontSize).toBe(22);
    expect(clone.active).toBe('floor1');
    expect(clone.getMap('floor0').transitions[0].target).toBe('floor1');
  });
});

describe('Project cell/scale settings', () => {
  it('defaults cellWidth/cellHeight/metersPerCell/showScale/glyphScale on a new project', () => {
    const project = Project.new();
    expect(project.cellWidth).toBe(13);
    expect(project.cellHeight).toBe(24);
    expect(project.metersPerCell).toBeNull();
    expect(project.showScale).toBe(false);
    expect(project.glyphScale).toBe(0.55);
  });

  it('round-trips non-default values through toDict/fromDict', () => {
    const project = Project.new();
    project.cellWidth = 20;
    project.cellHeight = 20;
    project.metersPerCell = 1.5;
    project.showScale = true;
    project.glyphScale = 0.9;
    const restored = Project.fromDict(project.toDict());
    expect(restored.cellWidth).toBe(20);
    expect(restored.cellHeight).toBe(20);
    expect(restored.metersPerCell).toBe(1.5);
    expect(restored.showScale).toBe(true);
    expect(restored.glyphScale).toBe(0.9);
  });

  it('defaults missing fields when loading an older-shaped payload', () => {
    const project = Project.new();
    const data = project.toDict();
    delete data.cell_width;
    delete data.cell_height;
    delete data.meters_per_cell;
    delete data.show_scale;
    delete data.glyph_scale;
    const restored = Project.fromDict(data);
    expect(restored.cellWidth).toBe(13);
    expect(restored.cellHeight).toBe(24);
    expect(restored.metersPerCell).toBeNull();
    expect(restored.showScale).toBe(false);
    expect(restored.glyphScale).toBe(0.55);
  });

  it('normalizes showScale to false when loading show_scale:true with meters_per_cell:null', () => {
    const project = Project.new();
    const data = { ...project.toDict(), meters_per_cell: null, show_scale: true };
    const restored = Project.fromDict(data);
    expect(restored.showScale).toBe(false);
  });
});

describe('generic object-kind verbs', () => {
  function buildPlan() {
    const plan = makePlan();
    const room = plan.addRoom(2, 2, 8, 5, '(A)\nHALL');
    const seg = plan.addSegment(15, 2, 15, 6);
    const note = plan.addNote(2, 10, 'NORTH');
    const spot = plan.addTransition(20, 2, 2, 2, 'floor1');
    return [plan, { room, segment: seg, note, transition: spot }];
  }

  it('resolves every kind', () => {
    const [plan, objs] = buildPlan();
    for (const [kind, obj] of Object.entries(objs)) {
      expect(plan.getObject(kind, obj.id)).toBe(obj);
    }
    expect(plan.getObject('room', 999)).toBeNull();
  });

  it('clamps and grows for every kind', () => {
    const [plan, objs] = buildPlan();
    for (const [kind, obj] of Object.entries(objs)) {
      plan.moveObject(kind, obj.id, -100, 3);
    }
    expect(plan.getObject('room', objs.room.id).x).toBe(0);
    expect(plan.getObject('segment', objs.segment.id).x1).toBe(0);
    expect(plan.getObject('note', objs.note.id).x).toBe(0);
    expect(plan.getObject('transition', objs.transition.id).x).toBe(0);
  });

  it('removes an object; deleting a room takes its doors', () => {
    const [plan, objs] = buildPlan();
    plan.toggleDoor(4, 2);
    plan.deleteObject('room', objs.room.id);
    expect(plan.rooms).toEqual([]);
    expect(plan.doors).toEqual([]);
    plan.deleteObject('note', objs.note.id);
    expect(plan.notes).toEqual([]);
  });

  it('objectAt prioritizes note > transition > room > segment', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 10, 8);
    const spot = plan.addTransition(2, 2, 3, 3);
    const note = plan.addNote(2, 2, 'X');
    expect(plan.objectAt(2, 2)).toEqual(['note', note.id]);
    expect(plan.objectAt(3, 3)).toEqual(['transition', spot.id]);
    expect(plan.objectAt(6, 6)).toEqual(['room', room.id]);
    expect(plan.objectAt(20, 20)).toBeNull();
  });

  it('bounds are uniform across kinds', () => {
    const [, objs] = buildPlan();
    expect([objs.note.x, objs.note.y, objs.note.right, objs.note.bottom]).toEqual([2, 10, 6, 10]);
    expect([objs.segment.x, objs.segment.y]).toEqual([15, 2]);
    expect([objs.segment.right, objs.segment.bottom]).toEqual([15, 6]);
  });
});

describe('zones', () => {
  it('adds and hit-tests a zone', () => {
    const plan = makePlan();
    const zone = plan.addZone(2, 2, 10, 6, 'WEST WING');
    expect(plan.zoneAt(5, 4).id).toBe(zone.id);
    expect(plan.zoneAt(15, 4)).toBeNull();
  });

  it('the generic verbs cover zones', () => {
    const plan = makePlan();
    const zone = plan.addZone(2, 2, 10, 6, 'WEST WING');
    plan.moveObject('zone', zone.id, -5, 1);
    expect([zone.x, zone.y]).toEqual([0, 3]);
    plan.resizeZone(zone.id, 0, 3, 0, 0);
    expect([zone.w, zone.h]).toEqual([1, 1]);
    plan.deleteObject('zone', zone.id);
    expect(plan.zones).toEqual([]);
  });

  it('rooms are hit before zones', () => {
    const plan = makePlan();
    plan.addZone(0, 0, 20, 12, 'WING');
    const room = plan.addRoom(2, 2, 8, 5);
    expect(plan.objectAt(4, 4)).toEqual(['room', room.id]);
    expect(plan.objectAt(15, 10)[0]).toBe('zone');
  });

  it('zoneOfRoom uses the room center', () => {
    const plan = makePlan(40, 20);
    plan.addZone(0, 0, 12, 10, 'WEST WING');
    plan.addZone(0, 10, 12, 8, 'WEST WING'); // irregular: second rect
    const inside = plan.addRoom(1, 1, 8, 5);
    const straddling = plan.addRoom(2, 12, 8, 4); // sits in the second rect
    const outside = plan.addRoom(20, 2, 8, 5);
    expect(plan.zoneOfRoom(inside)).toBe('WEST WING');
    expect(plan.zoneOfRoom(straddling)).toBe('WEST WING');
    expect(plan.zoneOfRoom(outside)).toBe('');
  });

  it('zones survive serialization; old files default to empty', () => {
    const plan = makePlan();
    plan.addZone(1, 1, 5, 4, 'EAST WING');
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.toDict()).toEqual(plan.toDict());
    expect(clone.zones[0].name).toBe('EAST WING');
    const data = plan.toDict();
    delete data.zones;
    expect(FloorPlan.fromDict(data).zones).toEqual([]);
  });

  it('zone description survives serialization and paste', () => {
    const plan = makePlan();
    const zone = plan.addZone(1, 1, 5, 4, 'WING');
    plan.setZoneDescription(zone.id, 'The working wing.');
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.zones[0].description).toBe('The working wing.');
    const created = plan.pasteObjects(plan.copyObjects([['zone', zone.id]]), 10, 10);
    expect(plan.getObject(...created[0]).description).toBe('The working wing.');
  });

  it('zone copy/paste', () => {
    const plan = makePlan();
    const zone = plan.addZone(2, 2, 6, 4, 'WING');
    const payload = plan.copyObjects([['zone', zone.id]]);
    const created = plan.pasteObjects(payload, 10, 10);
    const pasted = plan.getObject(...created[0]);
    expect([pasted.x, pasted.y, pasted.w, pasted.h]).toEqual([10, 10, 6, 4]);
    expect(pasted.name).toBe('WING');
  });

  it('marquee selection needs full containment for zones', () => {
    const plan = makePlan(40, 20);
    const zone = plan.addZone(0, 0, 20, 12, 'WING');
    const room = plan.addRoom(2, 2, 6, 4);
    const partial = plan.objectsInRect(1, 1, 10, 8, ['room', 'zone']);
    expect(partial).toEqual([['room', room.id]]);
    const full = plan.objectsInRect(0, 0, 25, 15, ['room', 'zone']);
    expect(full).toContainEqual(['zone', zone.id]);
  });
});

describe('objectsInRect (marquee queries)', () => {
  function buildPlan() {
    const plan = makePlan(40, 20);
    const room = plan.addRoom(2, 2, 8, 5);
    const wall = plan.addSegment(15, 3, 15, 8);
    const note = plan.addNote(4, 10, 'HELLO');
    return [plan, room, wall, note];
  }

  it('finds intersecting objects', () => {
    const [plan, room, wall] = buildPlan();
    const hits = plan.objectsInRect(0, 0, 20, 10, ['room', 'segment']);
    expect(new Set(hits.map((h) => h.join(':')))).toEqual(
      new Set([`room:${room.id}`, `segment:${wall.id}`]),
    );
  });

  it('touching counts as intersecting', () => {
    const [plan, room] = buildPlan();
    const hits = plan.objectsInRect(9, 6, 12, 8, ['room']); // overlaps one corner
    expect(hits).toEqual([['room', room.id]]);
  });

  it('a disjoint rect finds nothing', () => {
    const [plan] = buildPlan();
    expect(plan.objectsInRect(25, 12, 30, 18, ['room', 'segment'])).toEqual([]);
  });

  it('respects the kinds filter', () => {
    const [plan, , wall] = buildPlan();
    const hits = plan.objectsInRect(0, 0, 39, 19, ['segment']);
    expect(hits).toEqual([['segment', wall.id]]);
  });
});

describe('text setters', () => {
  it('growing note text grows the canvas', () => {
    const plan = makePlan(10, 5);
    const note = plan.addNote(2, 2, 'HI');
    plan.setNoteText(note.id, 'A MUCH LONGER CAPTION\nSECOND LINE');
    expect(plan.cols).toBeGreaterThanOrEqual(2 + 'A MUCH LONGER CAPTION'.length);
    expect(plan.rows).toBeGreaterThanOrEqual(4);
  });

  it('setters bump the revision', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 5, 4);
    const before = plan.rev;
    plan.setRoomLabel(room.id, '(A)\nHALL');
    expect(plan.rev).toBeGreaterThan(before);
  });

  it('mutations bump the revision', () => {
    const plan = makePlan();
    const room = plan.addRoom(0, 0, 5, 4);
    const before = plan.rev;
    plan.moveObject('room', room.id, 1, 0);
    expect(plan.rev).toBeGreaterThan(before);
  });
});

describe('locations', () => {
  it('keeps the marker, centered label geometry, and placement together', () => {
    const plan = makePlan(20, 10);
    const location = plan.addLocation(8, 4, 'HAVEN', '@', 'above');
    expect([location.labelX, location.labelY, location.right, location.bottom]).toEqual([
      6, 3, 10, 4,
    ]);
    expect(location.contains(8, 4)).toBe(true);
    expect(location.contains(6, 3)).toBe(true);
    expect(location.contains(5, 3)).toBe(false);

    plan.moveLocation(location.id, 3, 2);
    expect([location.x, location.y, location.labelX, location.labelY]).toEqual([11, 6, 9, 5]);
  });

  it('supports a label below the marker and grows the canvas for it', () => {
    const plan = makePlan(5, 5);
    const location = plan.addLocation(4, 4, 'PORT', 'O', 'below');
    expect(location.labelY).toBe(5);
    expect(plan.cols).toBe(6);
    expect(plan.rows).toBe(6);
  });

  it('centers every line in a multiline label as one block', () => {
    const plan = makePlan(20, 10);
    const location = plan.addLocation(8, 5, 'OLD\nKEEP', '@', 'above');
    expect(location.labelPlacements()).toEqual([
      [7, 3, 'OLD'],
      [6, 4, 'KEEP'],
    ]);
    expect(location.contains(7, 3)).toBe(true);
    expect(location.contains(6, 4)).toBe(true);
    expect(location.cells()).toContainEqual([8, 5]);
  });

  it('round-trips location data and continues the shared id sequence', () => {
    const plan = makePlan();
    const location = plan.addLocation(5, 4, 'KEEP', '#', 'below', 'Seat of the old kings.');
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.getLocation(location.id).toDict()).toEqual(location.toDict());
    expect(clone.addLocation(1, 1).id).toBeGreaterThan(location.id);
  });

  it('preserves omitted fields in a partial location update', () => {
    const plan = makePlan();
    const location = plan.addLocation(5, 4, 'KEEP', '#', 'below');
    plan.setLocation(location.id, {});
    expect(location.toDict()).toMatchObject({
      label: 'KEEP',
      description: '',
      symbol: '#',
      label_position: 'below',
    });
    expect(() => location.cells()).not.toThrow();
  });
});

describe('serialization', () => {
  function buildPlan() {
    const plan = makePlan();
    plan.addRoom(0, 0, 10, 5, '(A)\nHALL');
    plan.toggleDoor(3, 0);
    plan.addSegment(15, 0, 15, 4);
    plan.addNote(1, 12, 'SOUTH');
    return plan;
  }

  it('round-trips preserving everything', () => {
    const plan = buildPlan();
    const data = plan.toDict();
    const clone = FloorPlan.fromDict(data);
    expect(clone.toDict()).toEqual(data);
  });

  it('continues the id sequence after loading', () => {
    const plan = buildPlan();
    const clone = FloorPlan.fromDict(plan.toDict());
    const existing = new Set([
      ...clone.rooms.map((r) => r.id),
      ...clone.segments.map((s) => s.id),
      ...clone.notes.map((n) => n.id),
    ]);
    const newRoom = clone.addRoom(0, 8, 4, 4);
    expect(existing.has(newRoom.id)).toBe(false);
  });
});

describe('FloorPlan overmap position', () => {
  it('defaults to (0, 0)', () => {
    const plan = new FloorPlan();
    expect(plan.overmapCol).toBe(0);
    expect(plan.overmapRow).toBe(0);
  });

  it('round-trips a non-default position through toDict/fromDict', () => {
    const plan = new FloorPlan({ overmapCol: 3, overmapRow: -2 });
    const restored = FloorPlan.fromDict(plan.toDict());
    expect(restored.overmapCol).toBe(3);
    expect(restored.overmapRow).toBe(-2);
  });

  it('fromDict signals a missing position with null, for Project.fromDict to migrate', () => {
    const plan = new FloorPlan();
    const data = plan.toDict();
    delete data.overmap_col;
    delete data.overmap_row;
    const restored = FloorPlan.fromDict(data);
    expect(restored.overmapCol).toBeNull();
    expect(restored.overmapRow).toBeNull();
  });
});

describe('Project.fromDict overmap migration', () => {
  function mapEntry(name, position = null) {
    const plan = new FloorPlan({ name });
    const data = plan.toDict();
    if (position === null) {
      delete data.overmap_col;
      delete data.overmap_row;
    } else {
      data.overmap_col = position[0];
      data.overmap_row = position[1];
    }
    return data;
  }

  it('a fully old project (no positions at all) gets a simple horizontal row', () => {
    const project = Project.fromDict({
      maps: [mapEntry('a'), mapEntry('b'), mapEntry('c')],
      active: 'a',
    });
    expect(project.getMap('a').overmapCol).toBe(0);
    expect(project.getMap('b').overmapCol).toBe(1);
    expect(project.getMap('c').overmapCol).toBe(2);
    expect(project.maps.every((plan) => plan.overmapRow === 0)).toBe(true);
  });

  it('preserves explicit positions and fills in the rest around them, in list order', () => {
    const project = Project.fromDict({
      maps: [mapEntry('a', [1, 0]), mapEntry('b'), mapEntry('c')],
      active: 'a',
    });
    expect(project.getMap('a').overmapCol).toBe(1);
    expect(project.getMap('a').overmapRow).toBe(0);
    // 'b' skips the already-occupied (1, 0) and lands on (0, 0); 'c' then
    // skips both occupied cells and lands on (2, 0).
    expect(project.getMap('b').overmapCol).toBe(0);
    expect(project.getMap('c').overmapCol).toBe(2);
  });

  it('rejects two maps declaring the exact same explicit position', () => {
    expect(() =>
      Project.fromDict({
        maps: [mapEntry('a', [1, 1]), mapEntry('b', [1, 1])],
        active: 'a',
      }),
    ).toThrow(/overmap position/);
  });
});

describe('Project overmap collision APIs', () => {
  it('mapAtOvermapCell/isOvermapCellFree reflect the current layout', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    expect(project.mapAtOvermapCell(0, 0).name).toBe('a');
    expect(project.mapAtOvermapCell(1, 0).name).toBe('b');
    expect(project.mapAtOvermapCell(5, 5)).toBeNull();
    expect(project.isOvermapCellFree(0, 0)).toBe(false);
    expect(project.isOvermapCellFree(0, 0, { exceptName: 'a' })).toBe(true);
    expect(project.isOvermapCellFree(2, 2)).toBe(true);
  });

  it('moveMap relocates a map and returns true', () => {
    const project = Project.new(10, 10, 'a');
    expect(project.moveMap('a', 5, 5)).toBe(true);
    expect(project.getMap('a').overmapCol).toBe(5);
    expect(project.getMap('a').overmapRow).toBe(5);
  });

  it('moveMap returns false (no mutation) when the destination is occupied', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 5, overmapRow: 5 });
    expect(project.moveMap('a', 5, 5)).toBe(false);
    expect(project.getMap('a').overmapCol).toBe(0);
  });

  it('moveMap returns false for an unknown map name', () => {
    const project = Project.new(10, 10, 'a');
    expect(project.moveMap('nope', 1, 1)).toBe(false);
  });

  it('moveMap returns false for an out-of-domain position, independent of the codec', () => {
    const project = Project.new(10, 10, 'a');
    expect(project.moveMap('a', OVERMAP_COORD_CAP + 1, 0)).toBe(false);
    expect(project.moveMap('a', 0, -OVERMAP_COORD_CAP - 1)).toBe(false);
    expect(project.moveMap('a', 1.5, 0)).toBe(false);
  });

  it('swapMaps exchanges two maps’ overmap positions and returns true', () => {
    const project = Project.new(10, 10, 'a'); // (0, 0)
    project.addMap('b', 10, 10, { overmapCol: 5, overmapRow: 5 });
    expect(project.swapMaps('a', 'b')).toBe(true);
    expect(project.getMap('a').overmapCol).toBe(5);
    expect(project.getMap('a').overmapRow).toBe(5);
    expect(project.getMap('b').overmapCol).toBe(0);
    expect(project.getMap('b').overmapRow).toBe(0);
  });

  it('swapMaps returns false (no mutation) for an unknown map name on either side', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 5, overmapRow: 5 });
    expect(project.swapMaps('a', 'nope')).toBe(false);
    expect(project.swapMaps('nope', 'b')).toBe(false);
    expect(project.getMap('a').overmapCol).toBe(0);
    expect(project.getMap('b').overmapCol).toBe(5);
  });

  it('swapMaps returns false for swapping a map with itself', () => {
    const project = Project.new(10, 10, 'a');
    expect(project.swapMaps('a', 'a')).toBe(false);
    expect(project.getMap('a').overmapCol).toBe(0);
  });

  it('addMap with no position auto-picks the first free row-zero cell', () => {
    const project = Project.new(10, 10, 'a'); // occupies (0, 0)
    const b = project.addMap('b', 10, 10);
    expect(b.overmapCol).toBe(1);
    expect(b.overmapRow).toBe(0);
  });

  it('addMap with an explicit position uses it exactly', () => {
    const project = Project.new(10, 10, 'a');
    const b = project.addMap('b', 10, 10, { overmapCol: 7, overmapRow: 3 });
    expect(b.overmapCol).toBe(7);
    expect(b.overmapRow).toBe(3);
  });

  it('addMap throws on a duplicate name (existing behavior, unchanged)', () => {
    const project = Project.new(10, 10, 'a');
    expect(() => project.addMap('a', 10, 10)).toThrow(/already exists/);
  });

  it('addMap throws when the explicit position is already occupied', () => {
    const project = Project.new(10, 10, 'a');
    expect(() => project.addMap('b', 10, 10, { overmapCol: 0, overmapRow: 0 })).toThrow(/occupied/);
  });

  it('addMap throws when the explicit position is out of domain', () => {
    const project = Project.new(10, 10, 'a');
    expect(() =>
      project.addMap('b', 10, 10, { overmapCol: OVERMAP_COORD_CAP + 1, overmapRow: 0 }),
    ).toThrow(/out of range/);
  });
});

describe('Project.removeMap transition cleanup', () => {
  it('clears (not deletes) transitions on surviving maps that targeted the removed map', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const spot = project.getMap('a').addTransition(1, 1, 1, 1, 'b', 'to B');
    project.removeMap('b');
    const restored = project.getMap('a').getTransition(spot.id);
    expect(restored).not.toBeNull();
    expect(restored.target).toBe('');
    expect(restored.label).toBe('to B'); // geometry/label untouched
  });

  it('still refuses to delete the last remaining map', () => {
    const project = Project.new(10, 10, 'a');
    expect(() => project.removeMap('a')).toThrow(/at least one map/);
  });
});

describe('transitionTargetStatus', () => {
  it('is "ok" for a transition targeting a real, different map', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const spot = project.getMap('a').addTransition(0, 0, 1, 1, 'b');
    expect(transitionTargetStatus(project, project.getMap('a'), spot).status).toBe('ok');
  });

  it('is "empty" for a blank target', () => {
    const project = Project.new(10, 10, 'a');
    const spot = project.getMap('a').addTransition(0, 0, 1, 1, '');
    const result = transitionTargetStatus(project, project.getMap('a'), spot);
    expect(result.status).toBe('empty');
    expect(result.message).toBe('No target selected.');
  });

  it('is "missing" for a target naming a map that does not exist', () => {
    const project = Project.new(10, 10, 'a');
    const spot = project.getMap('a').addTransition(0, 0, 1, 1, 'nope');
    const result = transitionTargetStatus(project, project.getMap('a'), spot);
    expect(result.status).toBe('missing');
    expect(result.message).toBe("Target map 'nope' does not exist.");
  });

  it('is "self" for a transition targeting its own map', () => {
    const project = Project.new(10, 10, 'a');
    const spot = project.getMap('a').addTransition(0, 0, 1, 1, 'a');
    const result = transitionTargetStatus(project, project.getMap('a'), spot);
    expect(result.status).toBe('self');
    expect(result.message).toBe('A transition cannot target its own map.');
  });
});

describe('paint', () => {
  it('starts empty', () => {
    const plan = makePlan();
    expect(plan.paint.size).toBe(0);
    expect(plan.paintAt(3, 3)).toBeNull();
  });

  it('stamps and reads back a glyph', () => {
    const plan = makePlan();
    plan.setPaint(3, 4, '~');
    expect(plan.paintAt(3, 4)).toBe('~');
    expect(plan.paintAt(4, 4)).toBeNull(); // adjacent cell untouched
  });

  it('overwrites whatever was already painted at that cell', () => {
    const plan = makePlan();
    plan.setPaint(3, 4, '~');
    plan.setPaint(3, 4, '#');
    expect(plan.paintAt(3, 4)).toBe('#');
  });

  it('erases when given a null/empty char', () => {
    const plan = makePlan();
    plan.setPaint(3, 4, '~');
    plan.setPaint(3, 4, null);
    expect(plan.paintAt(3, 4)).toBeNull();
    expect(plan.paint.size).toBe(0);
    plan.setPaint(5, 5, '#');
    plan.setPaint(5, 5, '');
    expect(plan.paintAt(5, 5)).toBeNull();
  });

  it('bumps rev on every stamp/erase', () => {
    const plan = makePlan();
    const before = plan.rev;
    plan.setPaint(1, 1, '#');
    expect(plan.rev).toBeGreaterThan(before);
  });

  it('round-trips through toDict/fromDict', () => {
    const plan = makePlan();
    plan.setPaint(1, 1, '#');
    plan.setPaint(2, 2, '~');
    const clone = FloorPlan.fromDict(plan.toDict());
    expect(clone.paintAt(1, 1)).toBe('#');
    expect(clone.paintAt(2, 2)).toBe('~');
    expect(clone.paint.size).toBe(2);
  });

  it('toDict serializes paint as a plain [{x, y, char}] array', () => {
    const plan = makePlan();
    plan.setPaint(1, 1, '#');
    expect(plan.toDict().paint).toEqual([{ x: 1, y: 1, char: '#' }]);
  });

  it('defaults to no paint when loading an older-shaped payload', () => {
    const plan = makePlan();
    const data = plan.toDict();
    delete data.paint;
    const restored = FloorPlan.fromDict(data);
    expect(restored.paint.size).toBe(0);
  });

  it('contentExtent grows to fit painted cells, same as any other object', () => {
    const plan = makePlan();
    plan.setPaint(20, 12, '#');
    expect(plan.contentExtent()).toEqual([21, 13]);
  });

  it('setCanvasSize will not shrink below a painted cell', () => {
    const plan = makePlan();
    plan.setPaint(20, 12, '#');
    plan.setCanvasSize(5, 5);
    expect(plan.cols).toBeGreaterThanOrEqual(21);
    expect(plan.rows).toBeGreaterThanOrEqual(13);
  });
});
