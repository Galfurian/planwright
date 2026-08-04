import { describe, it, expect } from 'vitest';
import { Project, MAX_CANVAS_DIMENSION } from '../src/model.js';
import {
  Editor,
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
  DEFAULT_PAINT_CHAR,
  DEFAULT_LOCATION_SYMBOL,
  spanCorners,
  orthogonalEndpoint,
  fieldSpecFor,
} from '../src/editor.js';
import {
  LOCATION_MARKER_PALETTE,
  LOCATION_PALETTES,
  PAINT_PALETTES,
} from '../src/paint-palette.js';

// IMPORTANT for every test below: after undo()/redo()/cancelField(), the
// editor's `project`/`plan` are *replaced* (Project.fromDict builds a new
// instance) — always read state back through `editor.project`/`editor.plan`,
// never through a `plan`/`project` variable captured before the call, or
// you'll be reading stale, no-longer-live objects.

function projectWithRoom(x = 2, y = 2, w = 6, h = 6) {
  const project = Project.new(20, 20, 'floor0');
  const room = project.activeMap.addRoom(x, y, w, h);
  return { project, roomId: room.id };
}

describe('pure helpers', () => {
  it('spanCorners normalizes two drag corners regardless of drag direction', () => {
    expect(spanCorners([5, 5], [1, 1])).toEqual([1, 1, 5, 5]);
    expect(spanCorners([1, 5], [5, 1])).toEqual([1, 1, 5, 5]);
  });

  it('orthogonalEndpoint snaps to the longer axis', () => {
    expect(orthogonalEndpoint([0, 0], [5, 2])).toEqual([5, 0]);
    expect(orthogonalEndpoint([0, 0], [2, 5])).toEqual([0, 5]);
  });

  it('fieldSpecFor: room fields split the label into id/name, plus description', () => {
    const { project, roomId } = projectWithRoom();
    project.activeMap.setRoomLabel(roomId, '(A)\nHALL');
    project.activeMap.setRoomDescription(roomId, 'Dusty.');
    const spec = fieldSpecFor('room');
    expect(spec.load(project.activeMap, roomId)).toEqual({
      id: 'A',
      name: 'HALL',
      description: 'Dusty.',
      style: 'single',
    });
  });

  it('fieldSpecFor: note has a single text field', () => {
    const project = Project.new(10, 10, 'floor0');
    const note = project.activeMap.addNote(1, 1, 'hi');
    const spec = fieldSpecFor('note');
    expect(spec.load(project.activeMap, note.id)).toEqual({ text: 'hi' });
  });

  it('fieldSpecFor: location exposes its label, symbol, and label position', () => {
    const project = Project.new(10, 10, 'floor0');
    const location = project.activeMap.addLocation(5, 5, 'HAVEN', 'O', 'below');
    const spec = fieldSpecFor('location');
    expect(spec.load(project.activeMap, location.id)).toEqual({
      label: 'HAVEN',
      description: '',
      symbol: 'O',
      labelPosition: 'below',
    });
    expect(spec.fields.find((field) => field.name === 'label').control).toBe('textarea');
    expect(spec.fields.find((field) => field.name === 'symbol').control).toBe('symbol-palette');
    expect(spec.fields.map((field) => field.name)).toEqual([
      'label',
      'description',
      'labelPosition',
      'symbol',
    ]);
  });

  it('uses multiline controls for every centered label field', () => {
    expect(fieldSpecFor('room').fields.find((field) => field.name === 'name').control).toBe(
      'textarea',
    );
    expect(fieldSpecFor('transition').fields.find((field) => field.name === 'label').control).toBe(
      'textarea',
    );
  });

  it('fieldSpecFor: segments have no field spec', () => {
    expect(fieldSpecFor('segment')).toBeNull();
  });
});

describe('mode switching', () => {
  it('starts in SELECT mode and clears any in-progress drag on switch', () => {
    const { project } = projectWithRoom();
    const editor = new Editor(project);
    expect(editor.mode).toBe(MODE_SELECT);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0); // begins a draw-room drag
    editor.setMode(MODE_WALL);
    expect(editor.drag).toBeNull();
  });

  it('rejects an unknown mode', () => {
    const editor = new Editor(Project.new());
    expect(() => editor.setMode('FLY')).toThrow();
  });
});

describe('setMode cancels an in-progress drag safely (not just drag = null)', () => {
  it('a draw-room preview is simply discarded — nothing was ever mutated', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0);
    editor.pointerMove(5, 5);
    editor.setMode(MODE_WALL);
    expect(editor.drag).toBeNull();
    expect(editor.plan.rooms.length).toBe(0);
    expect(editor.undo()).toBe(false);
  });

  it('a move switched away from before any coordinate change reverts cleanly, no stray undo entry', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    editor.pointerDown(3, 3); // selects + begins a move, pushes undo
    editor.setMode(MODE_ROOM); // switched before any pointermove
    const room = editor.plan.getRoom(roomId);
    expect([room.x, room.y]).toEqual([2, 2]);
    expect(editor.undo()).toBe(false);
  });

  it('a move that already changed position is fully reverted, not left half-applied', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    const before = editor.project.toDict();
    editor.pointerDown(3, 3);
    editor.pointerMove(9, 9);
    editor.setMode(MODE_WALL);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.plan.getRoom(roomId).x).toBe(2);
    expect(editor.undo()).toBe(false); // reverted in place, not merely undoable
  });

  it('a resize that already changed size is fully reverted', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6); // x:2..7, y:2..7
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3); // select first
    const before = editor.project.toDict();
    editor.pointerDown(7, 4); // border of the now-selected room -> resize
    editor.pointerMove(12, 4);
    editor.setMode(MODE_ROOM);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.plan.getRoom(roomId).w).toBe(6);
  });
});

describe('SELECT mode: picking and clearing selection', () => {
  it('clicking empty space clears the selection', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    expect(editor.selection).toEqual(['room', roomId]);
    editor.pointerDown(15, 15);
    editor.pointerUp(15, 15);
    expect(editor.selection).toBeNull();
  });

  it('never selects a zone, even if one exists at the cell', () => {
    const project = Project.new(10, 10, 'floor0');
    project.activeMap.addZone(2, 2, 1, 1, 'WING');
    const editor = new Editor(project);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    expect(editor.selection).toBeNull();
  });
});

describe('ROOM mode: draw-room drag', () => {
  it('creates nothing until pointerUp, then creates the room spanning both corners', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(1, 1);
    editor.pointerMove(6, 5);
    expect(editor.plan.rooms.length).toBe(0);
    expect(editor.previewCells().has('1,1')).toBe(true);
    expect(editor.previewCells().has('6,5')).toBe(true);
    editor.pointerUp(6, 5);
    expect(editor.plan.rooms.length).toBe(1);
    const room = editor.plan.rooms[0];
    expect([room.x, room.y, room.w, room.h]).toEqual([1, 1, 6, 5]);
    expect(editor.selection).toEqual(['room', room.id]);
  });

  it('refuses to create a room smaller than MIN_ROOM_SIZE on either axis', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0);
    editor.pointerMove(1, 5);
    editor.pointerUp(1, 5);
    expect(editor.plan.rooms.length).toBe(0);
  });

  it('always creates a single-line room and requests focus for its name', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    expect(editor.drawStyle).toBe('single');
    editor.setMode(MODE_ROOM);
    editor.pointerDown(1, 1);
    editor.pointerUp(6, 5);
    expect(editor.plan.rooms[0].style).toBe('single');
    expect(editor.pendingFocusField).toBe('name');

    editor.setDrawStyle('double');
    editor.pointerDown(8, 1);
    editor.pointerUp(13, 5);
    expect(editor.plan.rooms[1].style).toBe('single');
  });
});

describe('WALL mode: draw-wall drag', () => {
  it('snaps a diagonal drag to a single orthogonal segment', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_WALL);
    editor.pointerDown(0, 0);
    editor.pointerMove(5, 3);
    editor.pointerUp(5, 3);
    expect(editor.plan.segments.length).toBe(1);
    const segment = editor.plan.segments[0];
    expect([segment.x1, segment.y1, segment.x2, segment.y2]).toEqual([0, 0, 5, 0]);
  });

  it('creates nothing when the drag never leaves its start cell', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_WALL);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    expect(editor.plan.segments.length).toBe(0);
  });

  it('draws a double-line wall once setDrawStyle picks it, sharing the setting with Room mode', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_WALL);
    editor.setDrawStyle('double');
    editor.pointerDown(0, 0);
    editor.pointerMove(5, 0);
    editor.pointerUp(5, 0);
    expect(editor.plan.segments[0].style).toBe('double');
  });
});

describe('DOOR mode', () => {
  it('toggles a door on a room wall, and leaves no undo entry when the cell is not a wall', () => {
    const { project, roomId } = projectWithRoom(0, 0, 6, 6);
    const editor = new Editor(project);
    editor.setMode(MODE_DOOR);
    editor.pointerDown(3, 3); // interior cell, not a wall
    expect(editor.plan.doors.length).toBe(0);
    expect(editor.undo()).toBe(false); // nothing was pushed for the failed toggle

    editor.pointerDown(0, 2); // left wall
    expect(editor.plan.doors.length).toBe(1);
    expect(editor.plan.doors[0].room_id).toBe(roomId);
    editor.pointerDown(0, 2); // same cell again removes it
    expect(editor.plan.doors.length).toBe(0);
  });

  it('toggles a door on a standalone wall segment too', () => {
    const project = Project.new(10, 10, 'floor0');
    const segment = project.activeMap.addSegment(1, 1, 6, 1);
    const editor = new Editor(project);
    editor.setMode(MODE_DOOR);
    editor.pointerDown(3, 1);
    expect(editor.plan.doors.length).toBe(1);
    expect(editor.plan.doors[0].segment_id).toBe(segment.id);
  });
});

describe('PAINT mode (the Brush)', () => {
  it('defaults paintChar to DEFAULT_PAINT_CHAR', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    expect(editor.paintChar).toBe(DEFAULT_PAINT_CHAR);
  });

  it('setPaintChar changes what the next stamp paints', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.setPaintChar('~');
    expect(editor.paintChar).toBe('~');
  });

  it('a plain click stamps exactly one cell, as one undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('#');
    editor.pointerDown(3, 4);
    editor.pointerUp(3, 4);
    expect(editor.plan.paintAt(3, 4)).toBe('#');
    expect(editor.undo()).toBe(true);
    expect(editor.project.activeMap.paintAt(3, 4)).toBeNull();
    expect(editor.undo()).toBe(false); // exactly one entry
  });

  it('dragging stamps every cell the pointer crosses, as one undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('=');
    editor.pointerDown(1, 1);
    editor.pointerMove(2, 1);
    editor.pointerMove(3, 1);
    editor.pointerUp(3, 1);
    expect(editor.plan.paintAt(1, 1)).toBe('=');
    expect(editor.plan.paintAt(2, 1)).toBe('=');
    expect(editor.plan.paintAt(3, 1)).toBe('=');
    expect(editor.undo()).toBe(true);
    const restored = editor.project.activeMap;
    expect(restored.paintAt(1, 1)).toBeNull();
    expect(restored.paintAt(2, 1)).toBeNull();
    expect(restored.paintAt(3, 1)).toBeNull();
    expect(editor.undo()).toBe(false); // the whole stroke is one entry
  });

  it('painting the same char over an already-identical cell is a dropped no-op', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.plan.setPaint(5, 5, '#');
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('#');
    editor.pointerDown(5, 5);
    editor.pointerUp(5, 5);
    expect(editor.undo()).toBe(false); // nothing actually changed
  });

  it('overwrites a wall/door/text cell — paint always wins', () => {
    const { project } = projectWithRoom(0, 0, 6, 6);
    const editor = new Editor(project);
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('X');
    editor.pointerDown(0, 0); // the room's own wall corner
    editor.pointerUp(0, 0);
    expect(editor.plan.paintAt(0, 0)).toBe('X');
  });

  it('cancelling mid-drag (pointerCancel) reverts every cell painted so far', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('=');
    editor.pointerDown(1, 1);
    editor.pointerMove(2, 1);
    editor.pointerCancel();
    const restored = editor.project.activeMap;
    expect(restored.paintAt(1, 1)).toBeNull();
    expect(restored.paintAt(2, 1)).toBeNull();
    expect(editor.undo()).toBe(false); // reverted, nothing left to undo
  });

  it('switching modes mid-drag reverts every cell painted so far', () => {
    const editor = new Editor(Project.new(10, 10, 'floor0'));
    editor.setMode(MODE_PAINT);
    editor.setPaintChar('=');
    editor.pointerDown(1, 1);
    editor.pointerMove(2, 1);
    editor.setMode(MODE_SELECT);
    const restored = editor.project.activeMap;
    expect(restored.paintAt(1, 1)).toBeNull();
    expect(restored.paintAt(2, 1)).toBeNull();
  });
});

describe('TEXT mode', () => {
  it('creates a placeholder note on an empty cell and selects it', () => {
    const project = Project.new(10, 10, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_TEXT);
    editor.pointerDown(2, 2);
    expect(editor.plan.notes.length).toBe(1);
    expect(editor.plan.notes[0].text).toBe('TEXT');
    expect(editor.selection).toEqual(['note', editor.plan.notes[0].id]);
  });

  it('selects an existing note instead of creating a second one', () => {
    const project = Project.new(10, 10, 'floor0');
    const note = project.activeMap.addNote(2, 2, 'hello');
    const editor = new Editor(project);
    editor.setMode(MODE_TEXT);
    editor.pointerDown(2, 2);
    expect(editor.plan.notes.length).toBe(1);
    expect(editor.selection).toEqual(['note', note.id]);
  });
});

describe('LOCATION mode', () => {
  it('offers every Brush palette plus a large dedicated marker palette', () => {
    expect(LOCATION_PALETTES[0]).toBe(LOCATION_MARKER_PALETTE);
    expect(LOCATION_PALETTES.slice(1)).toEqual(PAINT_PALETTES);

    const symbols = LOCATION_PALETTES.flatMap((palette) =>
      palette.groups.flatMap((group) => group.symbols.map(({ char }) => char)),
    );
    expect(symbols.length).toBeGreaterThanOrEqual(250);
    expect(new Set(symbols).size).toBeGreaterThanOrEqual(150);
    expect(symbols.every((symbol) => Array.from(symbol).length === 1)).toBe(true);
    for (const expected of ['T', '♠', '≈', '≋', '∿', '⚓', '♜', '☠']) {
      expect(symbols).toContain(expected);
    }
  });

  it('places a default location, selects it, and requests focus for its label', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_LOCATION);
    editor.pointerDown(8, 4);

    const location = editor.plan.locations[0];
    expect(location.toDict()).toMatchObject({
      x: 8,
      y: 4,
      label: '',
      symbol: DEFAULT_LOCATION_SYMBOL,
      label_position: 'above',
    });
    expect(editor.selection).toEqual(['location', location.id]);
    expect(editor.pendingFocusField).toBe('label');
    expect(editor.undo()).toBe(true);
    expect(editor.plan.locations).toEqual([]);
  });

  it('selects an existing location from either its marker or label instead of duplicating it', () => {
    const project = Project.new(20, 10, 'floor0');
    const location = project.activeMap.addLocation(8, 4, 'HAVEN', '@', 'above');
    const editor = new Editor(project);
    editor.setMode(MODE_LOCATION);
    editor.pointerDown(location.labelX, location.labelY);
    expect(editor.plan.locations).toHaveLength(1);
    expect(editor.selection).toEqual(['location', location.id]);
  });

  it('edits a selected location atomically through its field spec', () => {
    const project = Project.new(20, 10, 'floor0');
    const location = project.activeMap.addLocation(8, 4, 'HAVEN');
    const editor = new Editor(project);
    editor.selection = ['location', location.id];
    editor.focusField();
    expect(
      editor.applyField({
        label: 'OLD\nPORT',
        description: 'A busy harbor.',
        symbol: '#',
        labelPosition: 'below',
      }),
    ).toEqual({ ok: true });
    editor.blurField();
    expect(editor.plan.getLocation(location.id).toDict()).toMatchObject({
      label: 'OLD\nPORT',
      description: 'A busy harbor.',
      symbol: '#',
      label_position: 'below',
    });
    expect(editor.undo()).toBe(true);
    expect(editor.plan.getLocation(location.id).label).toBe('HAVEN');
  });
});

describe('MEASURE mode', () => {
  it('tracks a drag, previews its raster line, and keeps the result after release', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_MEASURE);
    editor.pointerDown(1, 1);
    editor.pointerMove(5, 3);
    expect(editor.measurement).toEqual({ start: [1, 1], end: [5, 3] });
    expect(editor.previewCells()).toEqual(new Set(['1,1', '2,1', '3,2', '4,2', '5,3']));
    editor.pointerUp(5, 3);
    expect(editor.measurement).toEqual({ start: [1, 1], end: [5, 3] });
    expect(editor.drag).toBeNull();
    expect(editor.undo()).toBe(false);
  });

  it('clears a measurement when cancelled or when leaving Measure mode', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_MEASURE);
    editor.pointerDown(1, 1);
    editor.pointerMove(5, 3);
    editor.pointerCancel();
    expect(editor.measurement).toBeNull();

    editor.pointerDown(2, 2);
    editor.pointerUp(4, 2);
    expect(editor.measurement).not.toBeNull();
    editor.setMode(MODE_SELECT);
    expect(editor.measurement).toBeNull();
  });
});

describe('SELECT mode: move drag is one undo step, not one per pointermove', () => {
  it('moves the room live during the drag, and undo reverts the whole gesture at once', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    const before = editor.project.toDict();

    editor.pointerDown(3, 3); // interior click: grabs at offset (1,1)
    editor.pointerMove(5, 5);
    editor.pointerMove(8, 8);
    editor.pointerUp(8, 8);

    const moved = editor.plan.getRoom(roomId);
    expect([moved.x, moved.y]).toEqual([7, 7]); // target (8-1, 8-1)
    expect(editor.project.toDict()).not.toEqual(before);

    expect(editor.undo()).toBe(true);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.undo()).toBe(false); // confirms only one entry was ever pushed
  });

  it('a move that nets no change is dropped as a no-op (nothing to undo)', () => {
    const { project } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3); // no pointermove at all
    expect(editor.undo()).toBe(false);
  });
});

describe('SELECT mode: resize only starts on the already-selected room border', () => {
  it('clicking an unselected room border selects/moves it instead of resizing', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6); // x:2..7, y:2..7
    const editor = new Editor(project);
    editor.pointerDown(7, 4); // right border, nothing selected yet
    editor.pointerUp(7, 4);
    const room = editor.plan.getRoom(roomId);
    expect([room.x, room.y, room.w, room.h]).toEqual([2, 2, 6, 6]); // unchanged: was a select, not a resize
    expect(editor.selection).toEqual(['room', roomId]);
  });

  it('a second gesture on the selected room border resizes it, clamped to MIN_ROOM_SIZE', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6); // x:2..7, y:2..7
    const editor = new Editor(project);
    editor.pointerDown(3, 3); // select via interior click
    editor.pointerUp(3, 3);

    editor.pointerDown(7, 4); // now the border of the *selected* room
    editor.pointerMove(10, 4);
    editor.pointerUp(10, 4);
    const resized = editor.plan.getRoom(roomId);
    expect([resized.x, resized.w]).toEqual([2, 9]); // x:2..10

    // Shrinking past MIN_ROOM_SIZE clamps rather than inverting.
    editor.pointerDown(10, 4);
    editor.pointerMove(0, 4);
    editor.pointerUp(0, 4);
    const clamped = editor.plan.getRoom(roomId);
    expect(clamped.w).toBeGreaterThanOrEqual(3);
  });

  it('segments and notes never enter a resize drag, even when already selected', () => {
    const project = Project.new(20, 20, 'floor0');
    const segment = project.activeMap.addSegment(2, 2, 8, 2);
    const editor = new Editor(project);
    editor.pointerDown(2, 2); // selects the segment (its own endpoint)
    editor.pointerUp(2, 2);
    expect(editor.selection).toEqual(['segment', segment.id]);

    editor.pointerDown(2, 2); // same endpoint again: still a move, never a resize
    editor.pointerMove(3, 5);
    editor.pointerUp(3, 5);
    const moved = editor.plan.getSegment(segment.id);
    // A resize would have changed x1/x2 independently of y; a move keeps
    // the segment's own shape (a straight horizontal 7-cell run) intact.
    expect(moved.x2 - moved.x1).toBe(6);
  });
});

describe('pointerCancel', () => {
  it('reverts an in-progress move to its pre-drag state', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    const before = editor.project.toDict();
    editor.pointerDown(3, 3);
    editor.pointerMove(9, 9);
    editor.pointerCancel();
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.plan.getRoom(roomId).x).toBe(2);
    expect(editor.drag).toBeNull();
  });

  it('is a no-op for an in-progress draw-room (nothing was ever pushed)', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0);
    editor.pointerMove(5, 5);
    editor.pointerCancel();
    expect(editor.plan.rooms.length).toBe(0);
    expect(editor.undo()).toBe(false);
  });
});

describe('deleteSelection', () => {
  it('deletes the selected room and clears the selection', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    expect(editor.deleteSelection()).toBe(true);
    expect(editor.plan.getRoom(roomId)).toBeNull();
    expect(editor.selection).toBeNull();
  });

  it('is a no-op with nothing selected', () => {
    const editor = new Editor(Project.new());
    expect(editor.deleteSelection()).toBe(false);
  });

  it('deletes an entire multi-selection as one undo step', () => {
    const project = Project.new(30, 20, 'floor0');
    const plan = project.activeMap;
    const roomA = plan.addRoom(1, 1, 4, 4);
    const roomB = plan.addRoom(10, 1, 4, 4);
    plan.addNote(20, 1, 'hi');
    plan.setPaint(25, 1, '~');
    const editor = new Editor(project);
    editor.setMode(MODE_MULTISELECT);
    editor.pointerDown(0, 0);
    editor.pointerMove(29, 19);
    editor.pointerUp(29, 19); // everything
    expect(editor.deleteSelection()).toBe(true);
    expect(editor.plan.getRoom(roomA.id)).toBeNull();
    expect(editor.plan.getRoom(roomB.id)).toBeNull();
    expect(editor.plan.notes.length).toBe(0);
    expect(editor.plan.paintAt(25, 1)).toBeNull();
    expect(editor.multiSelection).toEqual({ objects: [], doors: [], paint: [] });
    expect(editor.undo()).toBe(true);
    expect(editor.plan.getRoom(roomA.id)).not.toBeNull(); // one undo step restores all of it
  });

  it('deletes doors by position, without touching the wall they were on', () => {
    const project = Project.new(30, 20, 'floor0');
    const plan = project.activeMap;
    const room = plan.addRoom(1, 1, 5, 5);
    plan.toggleDoor(3, 1);
    const editor = new Editor(project);
    editor.setMode(MODE_MULTISELECT);
    editor.pointerDown(3, 1);
    editor.pointerUp(3, 1); // a click on just the door
    expect(editor.deleteSelection()).toBe(true);
    expect(editor.plan.doors).toEqual([]);
    expect(editor.plan.getRoom(room.id)).not.toBeNull();
  });

  it('an empty multi-selection falls through to the ordinary single-selection path', () => {
    const project = Project.new(20, 20, 'floor0');
    const room = project.activeMap.addRoom(1, 1, 4, 4);
    const editor = new Editor(project);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    expect(editor.deleteSelection()).toBe(true);
    expect(editor.plan.getRoom(room.id)).toBeNull();
  });
});

describe('deleteAt (middle-click delete, no prior selection needed)', () => {
  it('erases a painted glyph first, leaving the room underneath untouched', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.plan.setPaint(2, 2, '#');
    expect(editor.deleteAt(2, 2)).toBe(true);
    expect(editor.plan.paintAt(2, 2)).toBeNull();
    expect(editor.plan.getRoom(roomId)).not.toBeNull();
  });

  it('removes a door when there is no paint on top of it', () => {
    const { project } = projectWithRoom(2, 1, 10, 4);
    const editor = new Editor(project);
    editor.plan.toggleDoor(5, 1);
    expect(editor.plan.doors.length).toBe(1);
    expect(editor.deleteAt(5, 1)).toBe(true);
    expect(editor.plan.doors).toEqual([]);
  });

  it('deletes a visible location before a door underneath its marker', () => {
    const { project } = projectWithRoom(2, 1, 10, 4);
    const editor = new Editor(project);
    editor.plan.toggleDoor(5, 1);
    editor.plan.addLocation(5, 1, 'GATE');
    expect(editor.deleteAt(5, 1)).toBe(true);
    expect(editor.plan.locations).toEqual([]);
    expect(editor.plan.doors).toHaveLength(1);
  });

  it('deletes the topmost selectable object when there is no paint or door', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    expect(editor.deleteAt(3, 3)).toBe(true);
    expect(editor.plan.getRoom(roomId)).toBeNull();
  });

  it('clears the selection if the deleted object was selected', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    expect(editor.selection).toEqual(['room', roomId]);
    editor.deleteAt(3, 3);
    expect(editor.selection).toBeNull();
  });

  it('leaves selection untouched when deleting a different object', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6);
    const editor = new Editor(project);
    const note = editor.plan.addNote(15, 15, 'hi');
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    expect(editor.selection).toEqual(['room', roomId]);
    editor.deleteAt(15, 15);
    expect(editor.plan.getNote(note.id)).toBeNull();
    expect(editor.selection).toEqual(['room', roomId]);
  });

  it('is a no-op on empty floor and does not push an undo entry', () => {
    const editor = new Editor(Project.new());
    expect(editor.deleteAt(3, 3)).toBe(false);
    expect(editor.undo()).toBe(false);
  });

  it('is undo-able as a single step', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.deleteAt(3, 3);
    expect(editor.plan.getRoom(roomId)).toBeNull();
    expect(editor.undo()).toBe(true);
    expect(editor.plan.getRoom(roomId)).not.toBeNull();
  });
});

describe('field editing session', () => {
  it('redraws a selected room by editing its line style and undoes atomically', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.selection = ['room', roomId];
    editor.focusField();
    editor.applyField({ id: '', name: '', description: '', style: 'double' });
    editor.blurField();
    expect(editor.plan.getRoom(roomId).style).toBe('double');
    expect(editor.undo()).toBe(true);
    expect(editor.plan.getRoom(roomId).style).toBe('single');
  });

  it('focusField pushes exactly one undo entry across many applyField calls', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    const before = editor.project.toDict();

    editor.focusField();
    editor.applyField({ id: '', name: 'H', description: '' });
    editor.applyField({ id: '', name: 'HA', description: '' });
    editor.applyField({ id: '', name: 'HALL', description: '' });
    editor.blurField();

    expect(editor.plan.getRoom(roomId).label).toBe('HALL');
    expect(editor.undo()).toBe(true);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.undo()).toBe(false); // only one entry for the whole session
  });

  it('blurField drops the undo entry when nothing net changed', () => {
    const { project } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    editor.focusField();
    editor.applyField({ id: '', name: '', description: '' });
    editor.blurField();
    expect(editor.undo()).toBe(false);
  });

  it('cancelField reverts to the pre-session snapshot', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    editor.focusField();
    editor.applyField({ id: '', name: 'TEMP', description: '' });
    editor.cancelField();
    expect(editor.plan.getRoom(roomId).label).toBe('');
    expect(editor.isFieldSessionOpen).toBe(false);
  });

  it('blurField on an emptied note deletes it and clears the selection', () => {
    const project = Project.new(10, 10, 'floor0');
    const note = project.activeMap.addNote(2, 2, 'hi');
    const editor = new Editor(project);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.focusField();
    editor.applyField({ text: '' });
    editor.blurField();
    expect(editor.plan.getNote(note.id)).toBeNull();
    expect(editor.selection).toBeNull();
  });

  it('a click on the grid while a field session is open commits it first', () => {
    const { project, roomId } = projectWithRoom();
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    editor.focusField();
    editor.applyField({ id: '', name: 'HALL', description: '' });
    editor.pointerDown(15, 15); // clicks empty space in SELECT mode
    editor.pointerUp(15, 15);
    expect(editor.isFieldSessionOpen).toBe(false);
    expect(editor.plan.getRoom(roomId).label).toBe('HALL');
  });
});

describe('undo/redo cover both directions for door toggles and resize', () => {
  it('door toggle: undo removes it, redo puts it back', () => {
    const { project, roomId } = projectWithRoom(0, 0, 6, 6);
    const editor = new Editor(project);
    editor.setMode(MODE_DOOR);
    editor.pointerDown(0, 2);
    expect(editor.plan.doors.length).toBe(1);
    expect(editor.undo()).toBe(true);
    expect(editor.plan.doors.length).toBe(0);
    expect(editor.redo()).toBe(true);
    expect(editor.plan.doors.length).toBe(1);
    expect(editor.plan.doors[0].room_id).toBe(roomId);
  });

  it('resize: undo restores the original size, redo re-applies the resize', () => {
    const { project, roomId } = projectWithRoom(2, 2, 6, 6); // x:2..7
    const editor = new Editor(project);
    editor.pointerDown(3, 3);
    editor.pointerUp(3, 3);
    editor.pointerDown(7, 4);
    editor.pointerMove(10, 4);
    editor.pointerUp(10, 4);
    expect(editor.plan.getRoom(roomId).w).toBe(9);
    expect(editor.undo()).toBe(true);
    expect(editor.plan.getRoom(roomId).w).toBe(6);
    expect(editor.redo()).toBe(true);
    expect(editor.plan.getRoom(roomId).w).toBe(9);
  });
});

describe('field editing respects the canvas dimension cap (an editor invariant, not just a DOM assertion)', () => {
  it('rejects a note edit that would push the plan past MAX_CANVAS_DIMENSION, atomically', () => {
    const project = Project.new(20, 20, 'floor0');
    const note = project.activeMap.addNote(MAX_CANVAS_DIMENSION - 10, 5, 'hi');
    const editor = new Editor(project);
    editor.pointerDown(MAX_CANVAS_DIMENSION - 10, 5);
    editor.pointerUp(MAX_CANVAS_DIMENSION - 10, 5);
    expect(editor.selection).toEqual(['note', note.id]);
    const before = editor.project.toDict();

    editor.focusField();
    const overlong = 'x'.repeat(50); // note.right would land 39 cols past the cap
    const result = editor.applyField({ text: overlong });

    expect(result.ok).toBe(false);
    expect(typeof result.reason).toBe('string');
    expect(result.reason.length).toBeGreaterThan(0);
    expect(editor.plan.cols).toBeLessThanOrEqual(MAX_CANVAS_DIMENSION); // never exceeded, even transiently
    expect(editor.plan.getNote(note.id).text).toBe('hi'); // reverted, not the overlong paste

    editor.blurField();
    expect(editor.project.toDict()).toEqual(before); // net no-op session -> dropped
    expect(editor.undo()).toBe(false); // history was never left corrupted with a stray entry
  });

  it('accepts a note edit that stays within the cap', () => {
    const project = Project.new(20, 20, 'floor0');
    const note = project.activeMap.addNote(2, 2, 'hi');
    const editor = new Editor(project);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.focusField();
    const result = editor.applyField({ text: 'a longer but reasonable line' });
    expect(result.ok).toBe(true);
    editor.blurField();
    expect(editor.plan.getNote(note.id).text).toBe('a longer but reasonable line');
  });
});

describe('undo/redo across a mixed sequence', () => {
  it('round-trips draw, move, and delete', () => {
    const project = Project.new(20, 20, 'floor0');
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(1, 1);
    editor.pointerUp(6, 5);
    const room = editor.plan.rooms[0];

    editor.setMode(MODE_SELECT);
    editor.pointerDown(3, 3);
    editor.pointerMove(4, 4);
    editor.pointerUp(4, 4);

    editor.deleteSelection();
    expect(editor.plan.rooms.length).toBe(0);

    expect(editor.undo()).toBe(true); // undoes the delete
    expect(editor.plan.rooms.length).toBe(1);
    expect(editor.undo()).toBe(true); // undoes the move
    expect(editor.undo()).toBe(true); // undoes the draw
    expect(editor.plan.rooms.length).toBe(0);
    expect(editor.undo()).toBe(false);

    expect(editor.redo()).toBe(true); // redraws the room
    expect(editor.plan.rooms.length).toBe(1);
    expect(editor.redo()).toBe(true); // redoes the move
    expect(editor.redo()).toBe(true); // redoes the delete
    expect(editor.plan.rooms.length).toBe(0);
    expect(editor.redo()).toBe(false);
    void room;
  });
});

describe('exact undo/redo restoration (canvas size is no longer preserved-at-max)', () => {
  it('undo after enlarging the canvas restores the smaller previous size', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const before = editor.project.toDict();
    const result = editor.applyGridSettings({
      cols: 50,
      rows: 40,
      cellWidth: 13,
      cellHeight: 24,
      metersPerCell: null,
      showScale: false,
      glyphScale: 0.55,
    });
    expect(result.ok).toBe(true);
    expect(editor.plan.cols).toBe(50);
    expect(editor.undo()).toBe(true);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.plan.cols).toBe(20);
    expect(editor.plan.rows).toBe(10);
  });

  it('undo and redo restore cols, rows, cellWidth, cellHeight, metersPerCell, and showScale together', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const before = editor.project.toDict();
    editor.applyGridSettings({
      cols: 60,
      rows: 30,
      cellWidth: 22,
      cellHeight: 22,
      metersPerCell: 2,
      showScale: true,
      glyphScale: 0.8,
    });
    const after = editor.project.toDict();
    expect(editor.undo()).toBe(true);
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.redo()).toBe(true);
    expect(editor.project.toDict()).toEqual(after);
    expect(editor.project.cellWidth).toBe(22);
    expect(editor.project.cellHeight).toBe(22);
    expect(editor.project.metersPerCell).toBe(2);
    expect(editor.project.showScale).toBe(true);
    expect(editor.project.glyphScale).toBe(0.8);
  });
});

describe('applyGridSettings', () => {
  function baseSettings(overrides = {}) {
    return {
      cols: 30,
      rows: 16,
      cellWidth: 13,
      cellHeight: 24,
      metersPerCell: null,
      showScale: false,
      glyphScale: 0.55,
      ...overrides,
    };
  }

  it('applies valid settings as one atomic, undo-tracked operation', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const result = editor.applyGridSettings(baseSettings({ cols: 40, rows: 20 }));
    expect(result).toEqual({ ok: true });
    expect(editor.plan.cols).toBe(40);
    expect(editor.plan.rows).toBe(20);
    expect(editor.undo()).toBe(true);
    expect(editor.undo()).toBe(false); // exactly one undo entry
  });

  it('rejects cols above MAX_CANVAS_DIMENSION without touching the model', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const before = editor.project.toDict();
    const result = editor.applyGridSettings(baseSettings({ cols: MAX_CANVAS_DIMENSION + 1 }));
    expect(result.ok).toBe(false);
    expect(typeof result.reason).toBe('string');
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.undo()).toBe(false); // nothing was pushed
  });

  it('rejects cols/rows below 1', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    expect(editor.applyGridSettings(baseSettings({ cols: 0 })).ok).toBe(false);
    expect(editor.applyGridSettings(baseSettings({ rows: -3 })).ok).toBe(false);
  });

  it('rejects cell dimensions outside 4..128', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    expect(editor.applyGridSettings(baseSettings({ cellWidth: 3 })).ok).toBe(false);
    expect(editor.applyGridSettings(baseSettings({ cellHeight: 129 })).ok).toBe(false);
  });

  it('rejects metersPerCell below the 0.01 floor but accepts null', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    expect(editor.applyGridSettings(baseSettings({ metersPerCell: 0 })).ok).toBe(false);
    expect(editor.applyGridSettings(baseSettings({ metersPerCell: -1 })).ok).toBe(false);
    expect(editor.applyGridSettings(baseSettings({ metersPerCell: 0.005 })).ok).toBe(false);
    expect(editor.applyGridSettings(baseSettings({ metersPerCell: null })).ok).toBe(true);
  });

  it('forces showScale to false when metersPerCell is null, even if requested true', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    editor.applyGridSettings(baseSettings({ metersPerCell: null, showScale: true }));
    expect(editor.project.showScale).toBe(false);
  });

  it('rejects a non-boolean showScale, leaving the model untouched', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const before = editor.project.toDict();
    const result = editor.applyGridSettings(baseSettings({ showScale: 'yes' }));
    expect(result.ok).toBe(false);
    expect(editor.project.toDict()).toEqual(before);
  });

  it('applies a valid glyphScale', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const result = editor.applyGridSettings(baseSettings({ glyphScale: 0.9 }));
    expect(result.ok).toBe(true);
    expect(editor.project.glyphScale).toBe(0.9);
  });

  it('rejects glyphScale outside 0.2..2, leaving the model untouched', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const before = editor.project.toDict();
    for (const bad of [0.1, 2.1, 0, -1, NaN]) {
      const result = editor.applyGridSettings(baseSettings({ glyphScale: bad }));
      expect(result.ok).toBe(false);
    }
    expect(editor.project.toDict()).toEqual(before);
    expect(editor.undo()).toBe(false); // nothing was ever pushed
  });

  it('shrinking below existing content still succeeds, clamped by setCanvasSize', () => {
    const project = Project.new(40, 40, 'floor0');
    project.activeMap.addRoom(30, 30, 6, 6); // needs at least 36x36
    const editor = new Editor(project);
    const result = editor.applyGridSettings(baseSettings({ cols: 5, rows: 5 }));
    expect(result.ok).toBe(true);
    expect(editor.plan.cols).toBeGreaterThanOrEqual(36);
  });

  it('a no-op call (identical values) drops its undo entry', () => {
    const project = Project.new(20, 10, 'floor0');
    const editor = new Editor(project);
    const current = {
      cols: editor.plan.cols,
      rows: editor.plan.rows,
      cellWidth: editor.project.cellWidth,
      cellHeight: editor.project.cellHeight,
      metersPerCell: editor.project.metersPerCell,
      showScale: editor.project.showScale,
    };
    editor.applyGridSettings(current);
    expect(editor.undo()).toBe(false);
  });
});

describe('replaceProject', () => {
  function drawnRoomEditor() {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0);
    editor.pointerMove(3, 3);
    editor.pointerUp(3, 3);
    return editor;
  }

  it('replaces the project and clears the selection', () => {
    const editor = drawnRoomEditor();
    expect(editor.selection).not.toBeNull();
    const next = Project.new(40, 40, 'floor0');
    editor.replaceProject(next);
    expect(editor.project).toBe(next);
    expect(editor.selection).toBeNull();
  });

  it('resets undo/redo history — nothing from before the replacement can be undone', () => {
    const editor = drawnRoomEditor(); // has one undoable entry (the drawn room)
    editor.replaceProject(Project.new(20, 10, 'floor0'));
    expect(editor.undo()).toBe(false);
    expect(editor.redo()).toBe(false);
  });

  it('preserves the configured history limit', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'), { historyLimit: 3 });
    editor.replaceProject(Project.new(20, 10, 'floor0'));
    expect(editor.history.limit).toBe(3);
  });

  it('resets mode back to Select', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_WALL);
    editor.replaceProject(Project.new(20, 10, 'floor0'));
    expect(editor.mode).toBe(MODE_SELECT);
  });

  it('cancels an in-progress drag without touching the new project', () => {
    const editor = drawnRoomEditor();
    editor.setMode(MODE_ROOM);
    editor.pointerDown(5, 5); // mid-drag, no pointerUp yet
    const next = Project.new(20, 10, 'floor0');
    editor.replaceProject(next);
    expect(editor.drag).toBeNull();
    expect(editor.project).toBe(next);
  });

  it('closes an open field-editing session and clears lastOutcome', () => {
    const editor = drawnRoomEditor();
    editor.focusField();
    editor.lastOutcome = 'Some rejected action.';
    editor.replaceProject(Project.new(20, 10, 'floor0'));
    expect(editor.isFieldSessionOpen).toBe(false);
    expect(editor.lastOutcome).toBe('');
  });
});

describe('Transition mode: drawing', () => {
  it('a click (no drag) creates a 1x1 transition', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(5, 5);
    editor.pointerUp(5, 5);
    expect(editor.selection[0]).toBe('transition');
    const spot = editor.plan.getTransition(editor.selection[1]);
    expect(spot.w).toBe(1);
    expect(spot.h).toBe(1);
    expect(spot.x).toBe(5);
    expect(spot.y).toBe(5);
  });

  it('a drag creates a larger transition spanning the drag', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(2, 2);
    editor.pointerMove(4, 5);
    editor.pointerUp(4, 5);
    const spot = editor.plan.getTransition(editor.selection[1]);
    expect(spot.w).toBe(3);
    expect(spot.h).toBe(4);
  });

  it('defaults target to the first other map when one exists', () => {
    const project = Project.new(20, 10, 'floor0');
    project.addMap('floor1', 20, 10);
    const editor = new Editor(project);
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1);
    const spot = editor.plan.getTransition(editor.selection[1]);
    expect(spot.target).toBe('floor1');
  });

  it('defaults target to blank in a single-map project', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1);
    const spot = editor.plan.getTransition(editor.selection[1]);
    expect(spot.target).toBe('');
  });

  it('sets pendingFocusField to "target" after creating a transition', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1);
    expect(editor.pendingFocusField).toBe('target');
  });

  it('cancelling a draw (pointerCancel) creates nothing', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerMove(3, 3);
    editor.pointerCancel();
    expect(editor.plan.transitions.length).toBe(0);
  });

  it('pointer-down on an existing transition selects it instead of drawing a new one', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(5, 5);
    editor.pointerUp(5, 5);
    const firstId = editor.selection[1];
    editor.pendingFocusField = null; // simulate app.js having already consumed it
    editor.pointerDown(5, 5); // same cell, still in Transition mode
    expect(editor.selection).toEqual(['transition', firstId]);
    expect(editor.plan.transitions.length).toBe(1); // no duplicate created
    expect(editor.pendingFocusField).toBe('target'); // re-set on re-selection
  });

  it('undo removes a drawn transition; redo restores it', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1);
    expect(editor.plan.transitions.length).toBe(1);
    expect(editor.undo()).toBe(true);
    expect(editor.plan.transitions.length).toBe(0);
    expect(editor.redo()).toBe(true);
    expect(editor.plan.transitions.length).toBe(1);
  });
});

describe('Transition selection, movement, resize', () => {
  function editorWithTransition(w = 1, h = 1) {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    const spot = editor.plan.addTransition(5, 5, w, h, '');
    editor.selection = ['transition', spot.id];
    return { editor, spot };
  }

  it('a note layered over a transition wins selection priority', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.plan.addTransition(2, 2, 1, 1, '');
    editor.plan.addNote(2, 2, 'X');
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    expect(editor.selection[0]).toBe('note');
  });

  it('a transition layered over a room wins selection priority over the room', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.plan.addRoom(0, 0, 5, 5);
    editor.plan.addTransition(2, 2, 1, 1, '');
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    expect(editor.selection[0]).toBe('transition');
  });

  it('dragging a selected transition moves it', () => {
    const { editor, spot } = editorWithTransition(3, 3);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(6, 6); // interior, not on a border -> move
    editor.pointerMove(8, 8);
    editor.pointerUp(8, 8);
    expect(spot.x).toBe(7);
    expect(spot.y).toBe(7);
  });

  it('a 1x1 transition moves (not resizes) even when clicked exactly on its only cell', () => {
    const { editor, spot } = editorWithTransition(1, 1);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(5, 5); // the transition's only cell is simultaneously every "edge"
    editor.pointerMove(9, 9);
    editor.pointerUp(9, 9);
    expect(spot.w).toBe(1);
    expect(spot.h).toBe(1);
    expect(spot.x).toBe(9);
    expect(spot.y).toBe(9);
  });

  it('a larger transition resizes from its border, down to 1x1', () => {
    const { editor, spot } = editorWithTransition(3, 3); // (5,5)-(7,7)
    editor.setMode(MODE_SELECT);
    editor.pointerDown(5, 5); // top-left corner: both left and top edges
    editor.pointerMove(7, 7); // drag the top-left corner in to meet the fixed bottom-right
    editor.pointerUp(7, 7);
    expect(spot.w).toBe(1);
    expect(spot.h).toBe(1);
    expect(spot.x).toBe(7);
    expect(spot.y).toBe(7);
  });

  it("a room's resize minimum (3x3) is untouched by the transition minimum (1x1)", () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    const room = editor.plan.addRoom(5, 5, 3, 3);
    editor.selection = ['room', room.id];
    editor.setMode(MODE_SELECT);
    editor.pointerDown(5, 5);
    editor.pointerMove(7, 7); // would shrink to 1x1 if unclamped
    editor.pointerUp(7, 7);
    expect(room.w).toBe(3);
    expect(room.h).toBe(3);
  });
});

describe('declarative field spec', () => {
  it('fieldSpecFor("transition") declares target as a select and label as a textarea', () => {
    const spec = fieldSpecFor('transition');
    expect(spec.fields).toEqual([
      { name: 'target', control: 'select' },
      { name: 'label', control: 'textarea' },
    ]);
  });

  it('fieldSpecFor("room")/("note") still work, with the new declarative shape', () => {
    expect(fieldSpecFor('room').fields).toEqual([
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
    ]);
    expect(fieldSpecFor('note').fields).toEqual([{ name: 'text', control: 'textarea' }]);
  });

  it('transition load/apply round-trip target and label', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    const spot = editor.plan.addTransition(1, 1, 1, 1, '', '');
    editor.selection = ['transition', spot.id];
    editor.applyField({ target: 'somewhere', label: 'a door' });
    expect(editor.fieldValues()).toEqual({ target: 'somewhere', label: 'a door' });
  });
});

describe('replaceProject clears pendingFocusField', () => {
  it('clears a pending focus request from the old project', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1);
    expect(editor.pendingFocusField).toBe('target');
    editor.replaceProject(Project.new(20, 10, 'floor0'));
    expect(editor.pendingFocusField).toBeNull();
  });
});

describe('map commands: moveMap', () => {
  it('pushes exactly one undo entry on a successful move', () => {
    const project = Project.new(10, 10, 'a');
    const editor = new Editor(project);
    expect(editor.moveMap('a', 3, 3)).toBe(true);
    expect(project.getMap('a').overmapCol).toBe(3);
    expect(editor.undo()).toBe(true);
    expect(editor.undo()).toBe(false); // exactly one entry
  });

  it('rejects a move onto an occupied cell, pushing no undo entry', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 5, overmapRow: 5 });
    const editor = new Editor(project);
    expect(editor.moveMap('a', 5, 5)).toBe(false);
    expect(project.getMap('a').overmapCol).toBe(0);
    expect(editor.undo()).toBe(false);
  });

  it('moving to the exact same position is a dropped no-op', () => {
    const project = Project.new(10, 10, 'a');
    const editor = new Editor(project);
    expect(editor.moveMap('a', 0, 0)).toBe(true);
    expect(editor.undo()).toBe(false); // nothing actually changed
  });

  it('rejects an unknown map name, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.moveMap('nope', 1, 1)).toBe(false);
    expect(editor.undo()).toBe(false);
  });
});

describe('map commands: swapMaps', () => {
  it('exchanges two maps’ positions as one undo entry', () => {
    const project = Project.new(10, 10, 'a'); // (0, 0)
    project.addMap('b', 10, 10, { overmapCol: 5, overmapRow: 5 });
    const editor = new Editor(project);
    expect(editor.swapMaps('a', 'b')).toBe(true);
    expect(editor.project.getMap('a').overmapCol).toBe(5);
    expect(editor.project.getMap('b').overmapCol).toBe(0);
    expect(editor.undo()).toBe(true);
    expect(editor.project.getMap('a').overmapCol).toBe(0);
    expect(editor.project.getMap('b').overmapCol).toBe(5);
    expect(editor.undo()).toBe(false); // exactly one entry
  });

  it('rejects swapping with an unknown map name, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.swapMaps('a', 'nope')).toBe(false);
    expect(editor.undo()).toBe(false);
  });

  it('rejects swapping a map with itself, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.swapMaps('a', 'a')).toBe(false);
    expect(editor.undo()).toBe(false);
  });
});

describe('map commands: addMap', () => {
  it('creates a map at the given position as one undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.addMap('b', 2, 3)).toBe(true);
    const b = editor.project.getMap('b');
    expect(b.overmapCol).toBe(2);
    expect(b.overmapRow).toBe(3);
    expect(b.cols).toBe(80);
    expect(b.rows).toBe(24);
    expect(editor.undo()).toBe(true);
    expect(editor.project.getMap('b')).toBeNull();
    expect(editor.undo()).toBe(false);
  });

  it('rejects a duplicate name, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.addMap('a', 1, 1)).toBe(false);
    expect(editor.undo()).toBe(false);
  });

  it('rejects an occupied position, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.addMap('b', 0, 0)).toBe(false);
    expect(editor.project.getMap('b')).toBeNull();
    expect(editor.undo()).toBe(false);
  });
});

describe('map commands: renameMap', () => {
  it('renames as one undo entry', () => {
    const project = Project.new(10, 10, 'a');
    const editor = new Editor(project);
    expect(editor.renameMap('a', 'renamed')).toBe(true);
    expect(project.getMap('renamed')).not.toBeNull();
    expect(editor.undo()).toBe(true);
    expect(editor.project.getMap('a')).not.toBeNull();
    expect(editor.undo()).toBe(false);
  });

  it('renaming to the exact same name is a dropped no-op', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.renameMap('a', 'a')).toBe(true);
    expect(editor.undo()).toBe(false);
  });

  it('rejects renaming to a name already in use, pushing no undo entry', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const editor = new Editor(project);
    expect(editor.renameMap('a', 'b')).toBe(false);
    expect(editor.undo()).toBe(false);
  });
});

describe('map commands: removeMap', () => {
  it('removes a map and cleans dangling transition targets, as one undo entry', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const spot = project.getMap('a').addTransition(1, 1, 1, 1, 'b');
    const editor = new Editor(project);
    expect(editor.removeMap('b')).toBe(true);
    expect(project.getMap('b')).toBeNull();
    expect(project.getMap('a').getTransition(spot.id).target).toBe('');
    expect(editor.undo()).toBe(true);
    expect(editor.project.getMap('b')).not.toBeNull();
    expect(editor.project.getMap('a').getTransition(spot.id).target).toBe('b'); // undo restores it too
    expect(editor.undo()).toBe(false);
  });

  it('rejects deleting the last remaining map, pushing no undo entry', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.removeMap('a')).toBe(false);
    expect(editor.undo()).toBe(false);
  });
});

describe('cycleMap', () => {
  it('steps forward through maps in array order', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    editor.project.addMap('b', 10, 10);
    editor.project.addMap('c', 10, 10);
    expect(editor.plan.name).toBe('a');
    expect(editor.cycleMap(1)).toBe(true);
    expect(editor.plan.name).toBe('b');
    expect(editor.cycleMap(1)).toBe(true);
    expect(editor.plan.name).toBe('c');
  });

  it('wraps from the last map back to the first', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    editor.project.addMap('b', 10, 10);
    editor.switchMap('b');
    expect(editor.cycleMap(1)).toBe(true);
    expect(editor.plan.name).toBe('a');
  });

  it('steps backward and wraps from the first map to the last', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    editor.project.addMap('b', 10, 10);
    editor.project.addMap('c', 10, 10);
    expect(editor.cycleMap(-1)).toBe(true);
    expect(editor.plan.name).toBe('c');
  });

  it('is a no-op on a single-map project', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    expect(editor.cycleMap(1)).toBe(false);
    expect(editor.plan.name).toBe('a');
  });

  it('resets selection and mode to Select, exactly like switchMap does', () => {
    const editor = new Editor(Project.new(10, 10, 'a'));
    editor.project.addMap('b', 10, 10);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(1, 1);
    editor.pointerUp(6, 6);
    editor.pointerDown(2, 2); // selects the room in Select mode
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.cycleMap(1);
    expect(editor.mode).toBe(MODE_SELECT);
    expect(editor.selection).toBeNull();
  });
});

describe('switchMap', () => {
  it('switches the active map and is not undo-tracked', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const editor = new Editor(project);
    expect(editor.switchMap('b')).toBe(true);
    expect(project.active).toBe('b');
    expect(editor.undo()).toBe(false); // nothing to undo
  });

  it('returns false for an unknown map name, without changing the active map', () => {
    const project = Project.new(10, 10, 'a');
    const editor = new Editor(project);
    expect(editor.switchMap('nope')).toBe(false);
    expect(project.active).toBe('a');
  });

  it('resets selection, pendingFocusField, lastOutcome, and mode to Select', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const editor = new Editor(project);
    editor.setMode(MODE_TRANSITION);
    editor.pointerDown(1, 1);
    editor.pointerUp(1, 1); // selects a new transition, sets pendingFocusField
    editor.lastOutcome = 'stale message';
    editor.switchMap('b');
    expect(editor.selection).toBeNull();
    expect(editor.pendingFocusField).toBeNull();
    expect(editor.lastOutcome).toBe('');
    expect(editor.mode).toBe(MODE_SELECT);
  });

  it('finalizes (not discards) an open field session via the real blurField, dropping a no-op snapshot rather than stranding it', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const room = project.activeMap.addRoom(0, 0, 5, 4);
    const editor = new Editor(project);
    editor.selection = ['room', room.id];
    editor.focusField(); // pushes its own undo snapshot
    editor.switchMap('b'); // must call blurField(), not a raw reset
    expect(editor.isFieldSessionOpen).toBe(false);
    editor.switchMap('a');
    expect(editor.undo()).toBe(false); // the focusField/blurField pair was a no-op — dropped, not stranded
  });

  it('cancels an active pointer gesture before switching', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    project.activeMap.addRoom(0, 0, 5, 4);
    const editor = new Editor(project);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2); // starts a 'move' drag on the room, pushes undo
    editor.switchMap('b');
    expect(editor.drag).toBeNull();
    expect(editor.undo()).toBe(false); // the cancelled move's snapshot was popped, not left stranded
  });
});

describe('pauseInteraction', () => {
  it('cancels a gesture and finalizes a field session without touching selection or mode', () => {
    const project = Project.new(10, 10, 'a');
    const room = project.activeMap.addRoom(0, 0, 5, 4);
    const editor = new Editor(project);
    editor.selection = ['room', room.id];
    editor.setMode(MODE_ROOM);
    editor.focusField();
    editor.pauseInteraction();
    expect(editor.isFieldSessionOpen).toBe(false);
    expect(editor.selection).toEqual(['room', room.id]); // untouched
    expect(editor.mode).toBe(MODE_ROOM); // untouched
  });
});

describe('undo/redo preserves the active map across a switch', () => {
  it('undoing a content edit does not navigate back to whichever map was active when the edit happened', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const editor = new Editor(project);
    editor.setMode(MODE_ROOM);
    editor.pointerDown(0, 0);
    editor.pointerMove(3, 3);
    editor.pointerUp(3, 3); // edits map 'a', undo snapshot's active is 'a'
    editor.switchMap('b'); // not undo-tracked
    expect(editor.undo()).toBe(true);
    expect(editor.project.active).toBe('b'); // stayed on 'b', not silently back on 'a'
  });

  it('falls back to the snapshot’s own active map when the currently-active one won’t exist after the restore', () => {
    const project = Project.new(10, 10, 'a');
    const editor = new Editor(project);
    editor.addMap('c', 10, 10); // undo snapshot: {maps: [a], active: 'a'}; active stays 'a'
    editor.switchMap('c'); // not undo-tracked — active becomes 'c'
    // Undoing addMap('c') removes 'c' entirely — the currently-active map
    // ('c') won't exist in the restored snapshot, so this must fall back
    // to the snapshot's own recorded active ('a'), not stay on 'c'.
    expect(editor.undo()).toBe(true);
    expect(editor.project.getMap('c')).toBeNull();
    expect(editor.project.active).toBe('a');
  });
});

describe('travelToTransition', () => {
  it('switches to a transition’s target when resolvable', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const spot = project.getMap('a').addTransition(1, 1, 1, 1, 'b');
    const editor = new Editor(project);
    expect(editor.travelToTransition(spot.id)).toBe(true);
    expect(project.active).toBe('b');
  });

  it('refuses to navigate and sets lastOutcome when the target is unresolved', () => {
    const project = Project.new(10, 10, 'a');
    const spot = project.getMap('a').addTransition(1, 1, 1, 1, ''); // empty target
    const editor = new Editor(project);
    expect(editor.travelToTransition(spot.id)).toBe(false);
    expect(project.active).toBe('a');
    expect(editor.lastOutcome).toBe('No target selected.');
  });

  it('is not undo-tracked (travel is navigation, via switchMap)', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const spot = project.getMap('a').addTransition(1, 1, 1, 1, 'b');
    const editor = new Editor(project);
    editor.travelToTransition(spot.id);
    expect(editor.undo()).toBe(false);
  });
});

describe('MODE_MULTISELECT: filter panel state', () => {
  it('defaults every category to enabled', () => {
    const editor = new Editor(Project.new());
    expect(editor.multiSelectFilter).toEqual({
      room: true,
      segment: true,
      note: true,
      transition: true,
      location: true,
      door: true,
      paint: true,
    });
  });

  it('setMultiSelectFilter toggles one category without touching the others', () => {
    const editor = new Editor(Project.new());
    editor.setMultiSelectFilter('door', false);
    expect(editor.multiSelectFilter.door).toBe(false);
    expect(editor.multiSelectFilter.room).toBe(true);
  });
});

describe('MODE_MULTISELECT: selection gesture', () => {
  function buildScene() {
    const project = Project.new(30, 20, 'floor0');
    const plan = project.activeMap;
    const roomA = plan.addRoom(1, 1, 5, 5);
    const roomB = plan.addRoom(10, 1, 5, 5);
    plan.addNote(20, 1, 'hi');
    plan.toggleDoor(3, 1); // a door on roomA's top wall
    plan.setPaint(25, 1, '~');
    const editor = new Editor(project);
    editor.setMode(MODE_MULTISELECT);
    return { editor, plan, roomA, roomB };
  }

  it('a drag selects every enabled-category object whose bounds intersect the rect', () => {
    const { editor, roomA } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6); // covers roomA and its door, not roomB/note/paint
    editor.pointerUp(6, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomA.id]]);
    expect(editor.multiSelection.doors).toEqual(['3,1']);
    expect(editor.multiSelection.paint).toEqual([]);
  });

  it('a drag respects the filter — unchecking a category excludes it even inside the rect', () => {
    const { editor, roomA } = buildScene();
    editor.setMultiSelectFilter('door', false);
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomA.id]]);
    expect(editor.multiSelection.doors).toEqual([]);
  });

  it('a click (no movement) selects just the topmost matching thing, paint over door over object', () => {
    const { editor, plan } = buildScene();
    plan.setPaint(3, 1, '#'); // same cell as the door, on top of roomA's wall
    editor.pointerDown(3, 1);
    editor.pointerUp(3, 1);
    expect(editor.multiSelection).toEqual({ objects: [], doors: [], paint: ['3,1'] });
  });

  it('a click skips a category the filter has unchecked, falling through to the next layer', () => {
    const { editor, plan } = buildScene();
    plan.setPaint(3, 1, '#');
    editor.setMultiSelectFilter('paint', false);
    editor.pointerDown(3, 1);
    editor.pointerUp(3, 1);
    expect(editor.multiSelection).toEqual({ objects: [], doors: ['3,1'], paint: [] });
  });

  it('a plain drag/click replaces the previous selection', () => {
    const { editor, roomA, roomB } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomA.id]]);
    editor.pointerDown(9, 0);
    editor.pointerMove(16, 6);
    editor.pointerUp(16, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomB.id]]);
  });

  it('a Shift-drag adds to the existing selection instead of replacing it', () => {
    const { editor, roomA, roomB } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    editor.pointerDown(9, 0, { shiftKey: true });
    editor.pointerMove(16, 6);
    editor.pointerUp(16, 6);
    const kinds = editor.multiSelection.objects.map(([, id]) => id).sort();
    expect(kinds).toEqual([roomA.id, roomB.id].sort());
  });

  it('a Shift-drag over an already-selected object does not duplicate it', () => {
    const { editor, roomA } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    editor.pointerDown(0, 0, { shiftKey: true });
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomA.id]]);
  });

  it('a plain click on empty space clears the selection', () => {
    const { editor, roomA } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    expect(editor.multiSelection.objects).toEqual([['room', roomA.id]]);
    editor.pointerDown(27, 15);
    editor.pointerUp(27, 15);
    expect(editor.multiSelection).toEqual({ objects: [], doors: [], paint: [] });
  });

  it('shows the marquee rectangle mid-drag via previewCells()', () => {
    const { editor } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(2, 2);
    expect(editor.previewCells().has('1,1')).toBe(true);
    expect(editor.previewCells().has('0,0')).toBe(true);
  });

  it('selectionCells() highlights every selected object/door/paint cell', () => {
    const { editor, roomA } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    const cells = editor.selectionCells();
    expect(cells.has('1,1')).toBe(true); // roomA's own corner
    expect(cells.has('3,1')).toBe(true); // the door on its wall
    for (let y = roomA.y; y <= roomA.bottom; y++) {
      for (let x = roomA.x; x <= roomA.right; x++) expect(cells.has(`${x},${y}`)).toBe(true);
    }
  });

  it('selectionCells() shows the multi-selection even outside MULTISELECT mode, once non-empty', () => {
    const { editor } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    editor.setMode(MODE_SELECT);
    expect(editor.selectionCells().has('1,1')).toBe(true);
  });

  it('a fresh Select-mode click clears the stale multi-selection, so the two never visually fight', () => {
    const { editor } = buildScene();
    editor.pointerDown(0, 0);
    editor.pointerMove(6, 6);
    editor.pointerUp(6, 6);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(20, 1); // clicks the note instead
    editor.pointerUp(20, 1);
    expect(editor.multiSelection).toEqual({ objects: [], doors: [], paint: [] });
    expect(editor.selection[0]).toBe('note');
  });
});

describe('clipboard and paste preview', () => {
  function buildScene() {
    const project = Project.new(30, 20, 'floor0');
    const plan = project.activeMap;
    const room = plan.addRoom(1, 1, 4, 4, 'Hall');
    const editor = new Editor(project);
    return { editor, plan, room };
  }

  it('copies the single Select-mode selection', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    expect(editor.copySelectionToClipboard()).toBe(true);
    expect(editor.clipboard.objects[0].label).toBe('Hall');
  });

  it('copies the whole multi-selection when non-empty', () => {
    const { editor, plan } = buildScene();
    plan.addRoom(10, 1, 4, 4, 'Side');
    editor.setMode(MODE_MULTISELECT);
    editor.pointerDown(0, 0);
    editor.pointerMove(15, 6);
    editor.pointerUp(15, 6);
    expect(editor.copySelectionToClipboard()).toBe(true);
    expect(editor.clipboard.objects.length).toBe(2);
  });

  it('does nothing with no selection at all', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    expect(editor.copySelectionToClipboard()).toBe(false);
    expect(editor.clipboard).toBeNull();
  });

  it('startPendingPaste fails with an empty/no clipboard', () => {
    const { editor } = buildScene();
    expect(editor.startPendingPaste()).toBe(false);
  });

  it('a full copy -> paste round trip creates a new room and selects it', () => {
    const { editor, room } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    expect(editor.startPendingPaste()).toBe(true);
    expect(editor.pendingPaste.anchor).toBeNull();
    editor.updatePendingPaste(10, 10);
    expect(editor.pendingPaste.anchor).toEqual([10, 10]);
    editor.pointerDown(10, 10); // commits it — button state is irrelevant to the editor layer
    expect(editor.pendingPaste).toBeNull();
    const pastedRooms = editor.plan.rooms.filter((r) => r.id !== room.id);
    expect(pastedRooms.length).toBe(1);
    expect([pastedRooms[0].x, pastedRooms[0].y]).toEqual([10, 10]);
    expect(editor.selection).toEqual(['room', pastedRooms[0].id]);
  });

  it('committing a batch paste sets multiSelection instead of a single selection', () => {
    const { editor, plan } = buildScene();
    plan.addRoom(10, 1, 4, 4, 'Side');
    editor.setMode(MODE_MULTISELECT);
    editor.pointerDown(0, 0);
    editor.pointerMove(15, 6);
    editor.pointerUp(15, 6);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    editor.pointerDown(20, 10);
    expect(editor.selection).toBeNull();
    expect(editor.multiSelection.objects.length).toBe(2);
  });

  it('the paste commit is a single undo step', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    const roomCountBefore = editor.plan.rooms.length;
    editor.pointerDown(10, 10);
    expect(editor.plan.rooms.length).toBe(roomCountBefore + 1);
    expect(editor.undo()).toBe(true);
    expect(editor.plan.rooms.length).toBe(roomCountBefore);
  });

  it('cancelPendingPaste discards it without mutating the model', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    editor.cancelPendingPaste();
    expect(editor.pendingPaste).toBeNull();
    expect(editor.plan.rooms.length).toBe(1);
  });

  it('switching mode cancels a pending paste', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    editor.setMode(MODE_ROOM);
    expect(editor.pendingPaste).toBeNull();
  });

  it('switching maps cancels a pending paste', () => {
    const { editor } = buildScene();
    editor.project.addMap('b', 10, 10);
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    editor.switchMap('b');
    expect(editor.pendingPaste).toBeNull();
  });

  it("a click while a paste is pending commits it instead of the current mode's own click behavior", () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    editor.setMode(MODE_ROOM); // cancels the paste too, per the test above — re-arm it
    editor.startPendingPaste();
    const roomCountBefore = editor.plan.rooms.length;
    editor.pointerDown(15, 2); // MODE_ROOM would otherwise start a draw-room drag here
    expect(editor.drag).toBeNull();
    expect(editor.plan.rooms.length).toBe(roomCountBefore + 1);
  });

  it('previewCells() is empty before the first updatePendingPaste, then follows the anchor', () => {
    const { editor } = buildScene();
    editor.setMode(MODE_SELECT);
    editor.pointerDown(2, 2);
    editor.pointerUp(2, 2);
    editor.copySelectionToClipboard();
    editor.startPendingPaste();
    expect(editor.previewCells().size).toBe(0);
    editor.updatePendingPaste(10, 10);
    const cells = editor.previewCells();
    for (let y = 10; y <= 13; y++) {
      for (let x = 10; x <= 13; x++) expect(cells.has(`${x},${y}`)).toBe(true);
    }
  });
});
