import { describe, it, expect } from 'vitest';
import { Project } from '../src/model.js';
import { MAX_CANVAS_DIMENSION, OVERMAP_COORD_CAP } from '../src/model.js';
import {
  serializeProject,
  deserializeProject,
  ProjectFormatError,
  FORMAT_V3,
} from '../src/project-codec.js';

function baseMap(overrides = {}) {
  return {
    name: 'floor0',
    cols: 10,
    rows: 10,
    rooms: [],
    doors: [],
    segments: [],
    notes: [],
    transitions: [],
    zones: [],
    ...overrides,
  };
}

function basePayload(mapOverrides = {}) {
  return {
    format: FORMAT_V3,
    font_size: 18,
    active: 'floor0',
    maps: [baseMap(mapOverrides)],
  };
}

describe('project-codec round trip', () => {
  it('round-trips a multi-map project through serialize/deserialize', () => {
    const project = Project.new(20, 10, 'floor0');
    project.fontSize = 22;
    const plan = project.activeMap;
    plan.addRoom(0, 0, 10, 5, '(A)\nHALL');
    plan.toggleDoor(3, 0);
    plan.addNote(1, 7, 'SOUTH');
    plan.addTransition(5, 6, 1, 1, 'garden', 'entrance');
    project.addMap('garden', 30, 12);

    const text = serializeProject(project);
    const loaded = deserializeProject(text);

    expect(loaded.toDict()).toEqual(project.toDict());
    expect(loaded.fontSize).toBe(22);
    expect(loaded.maps.length).toBe(2);
  });

  it('embeds the format envelope', () => {
    const project = Project.new();
    const text = serializeProject(project);
    const payload = JSON.parse(text);
    expect(payload.format).toBe(FORMAT_V3);
  });
});

describe('format rejection', () => {
  it('rejects an unsupported format value', () => {
    const payload = { format: 'floorplan-editor-v2', cols: 10, rows: 5 };
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a missing format field', () => {
    const payload = { cols: 10, rows: 5, maps: [] };
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects invalid JSON', () => {
    expect(() => deserializeProject('{not json')).toThrow(ProjectFormatError);
  });

  it('rejects a non-string "active"', () => {
    const payload = basePayload();
    payload.active = 42;
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-numeric "font_size"', () => {
    const payload = basePayload();
    payload.font_size = 'huge';
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-integer "font_size"', () => {
    // Python's own save path only ever writes an int; a fractional value
    // can only come from a hand-edited/corrupted file, so it's rejected
    // rather than silently truncated (which is what Python's own
    // `int(20.5) == 20` would do if this ever reached that code — it
    // never does, because this check runs first).
    const payload = basePayload();
    payload.font_size = 20.5;
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-string map "name"', () => {
    const payload = basePayload({ name: 42 });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });
});

describe('dimension cap', () => {
  it('accepts a map at the cap', () => {
    const project = Project.new(MAX_CANVAS_DIMENSION, MAX_CANVAS_DIMENSION, 'floor0');
    const text = serializeProject(project);
    expect(() => deserializeProject(text)).not.toThrow();
  });

  it('rejects a map declared over the cap', () => {
    const payload = basePayload({ cols: MAX_CANVAS_DIMENSION + 1, rows: 10 });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a map that only *becomes* over the cap after loading', () => {
    // Declared dimensions are small and legal, but a room far from the
    // origin forces FloorPlan.fromDict's setCanvasSize/contentExtent
    // growth past the cap. A check against the raw declared cols/rows
    // alone would miss this entirely — the bug this test guards against.
    const payload = basePayload({
      cols: 10,
      rows: 10,
      rooms: [{ id: 1, x: 500, y: 500, w: 10, h: 10, label: '', description: '' }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects on save too, not just on load', () => {
    const project = Project.new(10, 10, 'floor0');
    project.activeMap.addRoom(500, 500, 10, 10);
    expect(() => serializeProject(project)).toThrow(ProjectFormatError);
  });
});

describe('structural validation of persisted objects', () => {
  it('rejects an unknown field on a room', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, label: '', description: '', color: 'red' }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a room missing a required field', () => {
    const payload = basePayload({
      rooms: [{ x: 0, y: 0, w: 5, h: 5 }], // no id
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts a room missing only optional fields (label/description default)', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
    });
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.activeMap.rooms[0].label).toBe('');
    expect(project.activeMap.rooms[0].description).toBe('');
  });

  it('rejects a non-integer numeric field', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0.5, y: 0, w: 5, h: 5, label: '', description: '' }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects an unknown field on a door', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, label: '', description: '' }],
      doors: [{ room_id: 1, edge: 'top', offset: 1, extra: true }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a door missing a required field', () => {
    const payload = basePayload({
      doors: [{ room_id: 1, edge: 'top' }], // no offset
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts a segment-anchored door (no edge)', () => {
    const payload = basePayload({
      segments: [{ id: 1, x1: 0, y1: 0, x2: 5, y2: 0 }],
      doors: [{ segment_id: 1, offset: 2 }],
    });
    const project = deserializeProject(JSON.stringify(payload));
    const door = project.activeMap.doors[0];
    expect(door.segment_id).toBe(1);
    expect(door.room_id).toBeNull();
    expect(door.edge).toBeNull();
  });

  it('rejects a door with neither room_id nor segment_id', () => {
    const payload = basePayload({
      doors: [{ offset: 1 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a door with both room_id and segment_id', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, label: '', description: '' }],
      segments: [{ id: 2, x1: 0, y1: 0, x2: 5, y2: 0 }],
      doors: [{ room_id: 1, segment_id: 2, edge: 'top', offset: 1 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a segment-anchored door that also declares an edge', () => {
    const payload = basePayload({
      segments: [{ id: 1, x1: 0, y1: 0, x2: 5, y2: 0 }],
      doors: [{ segment_id: 1, edge: 'top', offset: 1 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts a transition missing only its optional fields', () => {
    const payload = basePayload({
      transitions: [{ id: 1, x: 0, y: 0 }], // w/h/target/label all default
    });
    const project = deserializeProject(JSON.stringify(payload));
    const spot = project.activeMap.transitions[0];
    expect([spot.w, spot.h, spot.target, spot.label]).toEqual([1, 1, '', '']);
  });

  it('rejects a non-array "rooms"', () => {
    const payload = basePayload({ rooms: 'not-an-array' });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a map missing "cols"', () => {
    const payload = basePayload();
    delete payload.maps[0].cols;
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });
});

describe('cell size and scale field validation', () => {
  it('accepts valid cell_width/cell_height/meters_per_cell/show_scale', () => {
    const payload = basePayload();
    payload.cell_width = 18;
    payload.cell_height = 18;
    payload.meters_per_cell = 2;
    payload.show_scale = true;
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.cellWidth).toBe(18);
    expect(project.cellHeight).toBe(18);
    expect(project.metersPerCell).toBe(2);
    expect(project.showScale).toBe(true);
  });

  it('accepts a null meters_per_cell', () => {
    const payload = basePayload();
    payload.meters_per_cell = null;
    expect(() => deserializeProject(JSON.stringify(payload))).not.toThrow();
  });

  it('rejects cell_width outside 4..128', () => {
    for (const bad of [3, 129, 0, -1]) {
      const payload = basePayload();
      payload.cell_width = bad;
      expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
    }
  });

  it('rejects a non-integer cell_height', () => {
    const payload = basePayload();
    payload.cell_height = 20.5;
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects meters_per_cell below the 0.01 floor', () => {
    for (const bad of [0, -1, 0.005]) {
      const payload = basePayload();
      payload.meters_per_cell = bad;
      expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
    }
  });

  it('rejects a non-boolean show_scale', () => {
    const payload = basePayload();
    payload.show_scale = 'yes';
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts a valid glyph_scale', () => {
    const payload = basePayload();
    payload.glyph_scale = 0.9;
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.glyphScale).toBe(0.9);
  });

  it('rejects glyph_scale outside 0.2..2', () => {
    for (const bad of [0.1, 2.1, 0, -1]) {
      const payload = basePayload();
      payload.glyph_scale = bad;
      expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
    }
  });

  it('rejects a non-number glyph_scale', () => {
    const payload = basePayload();
    payload.glyph_scale = '0.9';
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });
});

describe('paint field validation', () => {
  it('accepts a valid paint entry', () => {
    const payload = basePayload({
      paint: [{ x: 1, y: 2, char: '#' }],
    });
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.activeMap.paintAt(1, 2)).toBe('#');
  });

  it('rejects an unknown field on a paint entry', () => {
    const payload = basePayload({
      paint: [{ x: 1, y: 2, char: '#', extra: true }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a paint entry missing a required field', () => {
    const payload = basePayload({
      paint: [{ x: 1, char: '#' }], // no y
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-integer x/y on a paint entry', () => {
    const payload = basePayload({
      paint: [{ x: 1.5, y: 2, char: '#' }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a paint char that is not exactly one character', () => {
    for (const bad of ['', 'ab']) {
      const payload = basePayload({
        paint: [{ x: 1, y: 2, char: bad }],
      });
      expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
    }
  });

  it('rejects a non-array "paint"', () => {
    const payload = basePayload({ paint: 'not-an-array' });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });
});

describe('location field validation', () => {
  it('round-trips a valid location', () => {
    const payload = basePayload({
      locations: [
        {
          id: 1,
          x: 4,
          y: 3,
          label: 'HAVEN',
          description: 'A sheltered port.',
          symbol: 'O',
          label_position: 'below',
        },
      ],
    });
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.activeMap.locations[0].toDict()).toEqual(payload.maps[0].locations[0]);
  });

  it('supplies backwards-compatible defaults for optional location fields', () => {
    const payload = basePayload({ locations: [{ id: 1, x: 4, y: 3 }] });
    const location = deserializeProject(JSON.stringify(payload)).activeMap.locations[0];
    expect(location.toDict()).toMatchObject({
      label: '',
      description: '',
      symbol: '@',
      label_position: 'above',
    });
  });

  it('accepts multiline labels', () => {
    const payload = basePayload({
      locations: [{ id: 1, x: 4, y: 3, label: 'OLD\nKEEP' }],
    });
    expect(deserializeProject(JSON.stringify(payload)).activeMap.locations[0].label).toBe(
      'OLD\nKEEP',
    );
  });

  it('rejects invalid symbols and positions', () => {
    for (const location of [
      { id: 1, x: 4, y: 3, symbol: '' },
      { id: 1, x: 4, y: 3, symbol: '@@' },
      { id: 1, x: 4, y: 3, label_position: 'left' },
    ]) {
      expect(() =>
        deserializeProject(JSON.stringify(basePayload({ locations: [location] }))),
      ).toThrow(ProjectFormatError);
    }
  });
});

describe('string and enum validation (every field the spec types as a string)', () => {
  it('rejects a non-string note "text"', () => {
    // { "id": 3, "x": 1, "y": 2, "text": 47 } — passes numeric/required
    // checks but must still be rejected: text is typed as a string.
    const payload = basePayload({
      notes: [{ id: 3, x: 1, y: 2, text: 47 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-string door "edge"', () => {
    // { "room_id": 1, "edge": 99, "offset": 2 } — 99 isn't a string at
    // all, let alone one of the four valid edge names.
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
      doors: [{ room_id: 1, edge: 99, offset: 2 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a door "edge" that is a string but not one of the four valid values', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
      doors: [{ room_id: 1, edge: 'diagonal', offset: 2 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts every valid door edge value', () => {
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      const payload = basePayload({
        rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
        doors: [{ room_id: 1, edge, offset: 2 }],
      });
      expect(() => deserializeProject(JSON.stringify(payload))).not.toThrow();
    }
  });

  it('rejects non-string room label/description', () => {
    // { "label": [], "description": false } — wrong types for both
    // optional string fields at once.
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, label: [], description: false }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-string transition target/label', () => {
    const payload = basePayload({
      transitions: [{ id: 1, x: 0, y: 0, target: 5 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-string zone name/description', () => {
    const payload = basePayload({
      zones: [{ id: 1, x: 0, y: 0, name: 123 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a room/segment "style" that is a string but not "single"/"double"', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, style: 'triple' }],
      segments: [{ id: 2, x1: 0, y1: 0, x2: 5, y2: 0, style: 'thick' }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects a non-string room/segment "style"', () => {
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, style: 7 }],
    });
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('accepts every valid room/segment style value, and defaults to single when absent', () => {
    for (const style of ['single', 'double']) {
      const payload = basePayload({
        rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, style }],
        segments: [{ id: 2, x1: 0, y1: 0, x2: 5, y2: 0, style }],
      });
      const project = deserializeProject(JSON.stringify(payload));
      expect(project.activeMap.rooms[0].style).toBe(style);
      expect(project.activeMap.segments[0].style).toBe(style);
    }
    const payload = basePayload({
      rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
      segments: [{ id: 2, x1: 0, y1: 0, x2: 5, y2: 0 }],
    });
    const project = deserializeProject(JSON.stringify(payload));
    expect(project.activeMap.rooms[0].style).toBe('single');
    expect(project.activeMap.segments[0].style).toBe('single');
  });

  it('every rejection in this describe block is a ProjectFormatError raised before Project.fromDict runs', () => {
    // A blanket check that these failures are all caught by validation,
    // not by an unrelated native TypeError surfacing partway through
    // model construction.
    const badPayloads = [
      basePayload({ notes: [{ id: 3, x: 1, y: 2, text: 47 }] }),
      basePayload({
        rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5 }],
        doors: [{ room_id: 1, edge: 99, offset: 2 }],
      }),
      basePayload({
        rooms: [{ id: 1, x: 0, y: 0, w: 5, h: 5, label: [], description: false }],
      }),
    ];
    for (const payload of badPayloads) {
      let caught;
      try {
        deserializeProject(JSON.stringify(payload));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ProjectFormatError);
    }
  });
});

describe('overmap position validation', () => {
  it('accepts a payload with valid explicit positions on every map', () => {
    const payload = basePayload();
    payload.maps[0].overmap_col = 2;
    payload.maps[0].overmap_row = -1;
    expect(() => deserializeProject(JSON.stringify(payload))).not.toThrow();
  });

  it('accepts a payload with no overmap fields at all (pre-existing files)', () => {
    const payload = basePayload();
    expect(() => deserializeProject(JSON.stringify(payload))).not.toThrow();
  });

  it('rejects overmap_col without overmap_row, and vice versa', () => {
    const withCol = basePayload();
    withCol.maps[0].overmap_col = 1;
    expect(() => deserializeProject(JSON.stringify(withCol))).toThrow(ProjectFormatError);

    const withRow = basePayload();
    withRow.maps[0].overmap_row = 1;
    expect(() => deserializeProject(JSON.stringify(withRow))).toThrow(ProjectFormatError);
  });

  it('rejects an out-of-domain or non-integer overmap position', () => {
    for (const bad of [OVERMAP_COORD_CAP + 1, -OVERMAP_COORD_CAP - 1, 1.5]) {
      const payload = basePayload();
      payload.maps[0].overmap_col = bad;
      payload.maps[0].overmap_row = 0;
      expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
    }
  });

  it('rejects two maps declaring the same explicit overmap position', () => {
    const payload = basePayload();
    payload.maps.push(JSON.parse(JSON.stringify(payload.maps[0])));
    payload.maps[0].name = 'a';
    payload.maps[1].name = 'b';
    payload.maps[0].overmap_col = 3;
    payload.maps[0].overmap_row = 3;
    payload.maps[1].overmap_col = 3;
    payload.maps[1].overmap_row = 3;
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects two maps with the same name', () => {
    const payload = basePayload();
    payload.maps.push(JSON.parse(JSON.stringify(payload.maps[0])));
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });

  it('rejects two maps that both omit "name" (both would default to the same name)', () => {
    const payload = basePayload();
    const second = JSON.parse(JSON.stringify(payload.maps[0]));
    delete payload.maps[0].name;
    delete second.name;
    payload.maps.push(second);
    expect(() => deserializeProject(JSON.stringify(payload))).toThrow(ProjectFormatError);
  });
});
