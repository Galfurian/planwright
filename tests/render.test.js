import { describe, it, expect } from 'vitest';
import { FloorPlan, UP, RIGHT, DOWN, LEFT } from '../src/model.js';
import { renderAscii, renderGrid, charForMasks, wallMasks } from '../src/render.js';

describe('single room', () => {
  it('renders as a box', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    expect(renderAscii(plan)).toBe('┌─────┐\n│     │\n│     │\n└─────┘\n');
  });

  it('centers a short label', () => {
    const plan = new FloorPlan({ cols: 12, rows: 6 });
    plan.addRoom(0, 0, 9, 5, 'AB');
    expect(renderAscii(plan)).toBe('┌───────┐\n│       │\n│  AB   │\n│       │\n└───────┘\n');
  });

  it('centers a multiline label', () => {
    const plan = new FloorPlan({ cols: 12, rows: 8 });
    plan.addRoom(0, 0, 10, 6, '(A)\nHALL');
    const lines = renderAscii(plan).split('\n');
    expect(lines[2]).toBe('│  (A)   │');
    expect(lines[3]).toBe('│  HALL  │');
  });

  it('wraps a long label inside the room', () => {
    const plan = new FloorPlan({ cols: 12, rows: 8 });
    plan.addRoom(0, 0, 8, 6, 'LONG NAME');
    const text = renderAscii(plan);
    expect(text).toContain('LONG');
    expect(text).toContain('NAME');
    for (const line of text.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(8);
    }
  });
});

describe('shared walls', () => {
  it('side-by-side rooms share junctions', () => {
    const plan = new FloorPlan({ cols: 16, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    plan.addRoom(6, 0, 7, 4);
    expect(renderAscii(plan)).toBe('┌─────┬─────┐\n│     │     │\n│     │     │\n└─────┴─────┘\n');
  });

  it('stacked rooms share junctions', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addRoom(0, 0, 7, 4);
    plan.addRoom(0, 3, 7, 4);
    expect(renderAscii(plan)).toBe(
      '┌─────┐\n│     │\n│     │\n├─────┤\n│     │\n│     │\n└─────┘\n',
    );
  });
});

describe('doors', () => {
  it('renders as a hash', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    plan.toggleDoor(6, 1);
    const lines = renderAscii(plan).split('\n');
    expect(lines[1]).toBe('│     #');
  });

  it('the cell kind is door', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    plan.toggleDoor(6, 1);
    const grid = renderGrid(plan);
    const [char, kind] = grid[1][6];
    expect(char).toBe('#');
    expect(kind).toBe('door');
  });
});

describe('segments and notes', () => {
  it('renders a segment with end ticks', () => {
    const plan = new FloorPlan({ cols: 8, rows: 3 });
    plan.addSegment(0, 0, 3, 0);
    expect(renderAscii(plan)).toBe('╶──╴\n');
  });

  it('merges a segment into a room wall', () => {
    const plan = new FloorPlan({ cols: 10, rows: 8 });
    plan.addRoom(0, 0, 7, 4);
    plan.addSegment(3, 3, 3, 5);
    const lines = renderAscii(plan).split('\n');
    expect(lines[3]).toBe('└──┬──┘');
    expect(lines[4]).toBe('   │');
    expect(lines[5]).toBe('   ╵');
  });

  it('renders a note at its position', () => {
    const plan = new FloorPlan({ cols: 10, rows: 4 });
    plan.addNote(1, 1, 'HI');
    expect(renderAscii(plan)).toBe('\n HI\n');
  });

  it('renders a multiline note', () => {
    const plan = new FloorPlan({ cols: 10, rows: 4 });
    plan.addNote(0, 0, 'AB\nCD');
    expect(renderAscii(plan)).toBe('AB\nCD\n');
  });
});

describe('Unicode: code points, not UTF-16 code units (verified against real Python output)', () => {
  it('an astral character (emoji) in a room label renders as one glyph, centered correctly', () => {
    // Verified directly: `render_ascii` on this exact plan in Python
    // produces this exact string. JS's raw `.length`/`.slice()` operate on
    // UTF-16 code units (🏰 is 2 units), which would miscount width and
    // risk splitting its surrogate pair; code-point-safe wrapping/clipping
    // avoids both.
    const plan = new FloorPlan({ cols: 14, rows: 6 });
    plan.addRoom(0, 0, 12, 5, '🏰CASTLE');
    expect(renderAscii(plan)).toBe(
      '┌──────────┐\n│          │\n│ 🏰CASTLE  │\n│          │\n└──────────┘\n',
    );
  });

  it('an astral character in a note renders as one glyph', () => {
    const plan = new FloorPlan({ cols: 14, rows: 4 });
    plan.addNote(1, 1, '🏰 castle');
    expect(renderAscii(plan)).toBe('\n 🏰 castle\n');
  });

  it('a tab character in a label that fits without wrapping stays literal — the fast path never expands it', () => {
    // `label_layout` checks the *raw*, un-expanded length against the
    // room's inner width first; tab expansion only happens inside the
    // wrap path (see the next test). This case's label is short enough
    // that it never reaches wrapping, so the tab stays a literal
    // single-width character — this is a fast-path regression test, not
    // a wrapping test. Verified directly against Python's render_ascii.
    const plan = new FloorPlan({ cols: 14, rows: 6 });
    plan.addRoom(0, 0, 12, 5, 'A\tB');
    expect(renderAscii(plan)).toBe(
      '┌──────────┐\n│          │\n│   A\tB    │\n│          │\n└──────────┘\n',
    );
  });

  it('a tab that forces wrapping expands to spaces first, exactly like Python', () => {
    // This is the case the previous test does NOT cover: the label is
    // long enough (raw length 4 > inner width 3) to hit the actual
    // wrap path. Verified directly against Python:
    // `textwrap.wrap('A \tA', width=3, break_long_words=True,
    // break_on_hyphens=False)` returns `['A', 'A']`, not `['A A']` —
    // the tab expands to 6 more spaces (to the next tab-stop-8 column),
    // which doesn't fit in width 3, forcing a second line. A naive
    // `.split(/\s+/)`-based wrapper (tried first, wrong) would have
    // collapsed the whitespace run and returned one line, "A A".
    const plan = new FloorPlan({ cols: 8, rows: 6 });
    plan.addRoom(0, 0, 5, 5, 'A \tA');
    expect(renderAscii(plan)).toBe('┌───┐\n│ A │\n│ A │\n│   │\n└───┘\n');
  });

  it('a non-breaking space (U+00A0) is not a word-break point, matching Python exactly', () => {
    // Verified directly against Python: `_whitespace` (the set textwrap
    // splits words on) is ASCII-only (`\t\n\v\f\r `) — U+00A0 is not in
    // it, so "A A" (with a literal U+00A0 between the letters) is one
    // unbreakable chunk, unlike JS's `\s` regex,
    // which does match U+00A0. At room width 5 (inner width 3) the whole
    // 3-character chunk fits on one line without needing to break.
    const plan = new FloorPlan({ cols: 8, rows: 6 });
    plan.addRoom(0, 0, 5, 5, 'A\u00A0A');
    expect(renderAscii(plan)).toBe('┌───┐\n│   │\n│A\u00A0A│\n│   │\n└───┘\n');
  });

  it('an isolated non-breaking space that must break onto its own line vanishes, matching Python exactly', () => {
    // The narrowest possible room (w=3, inner width 1) forces
    // "A\u00A0A" (one unbreakable 3-char chunk) to hard-break character
    // by character. Verified directly against Python: the middle
    // U+00A0, once alone on what would be its own broken-off line, satisfies
    // the *generic* `str.strip() == ''` check (which — unlike the ASCII-only
    // splitting step — does treat U+00A0 as whitespace) and gets silently
    // dropped as trailing whitespace, producing two lines ("A", "A"), not
    // three. This is Python's actual, if surprising, behavior — ported
    // as-is, not "fixed".
    const plan = new FloorPlan({ cols: 6, rows: 8 });
    plan.addRoom(0, 0, 3, 8, 'A\u00A0A');
    expect(renderAscii(plan)).toBe('┌─┐\n│ │\n│ │\n│A│\n│A│\n│ │\n│ │\n└─┘\n');
  });
});

describe('an unlabeled transition never affects rendering/export', () => {
  it('adding a transition with no label does not change renderAscii output', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    const before = renderAscii(plan);
    plan.addTransition(1, 1, 3, 2, 'somewhere'); // no label
    expect(renderAscii(plan)).toBe(before);
  });

  it('an unlabeled transition spanning wall/room content does not alter renderGrid’s chars/kinds', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4);
    const before = renderGrid(plan);
    plan.addTransition(0, 0, 7, 4, 'somewhere'); // covers the whole room, no label
    const after = renderGrid(plan);
    expect(after).toEqual(before);
  });
});

describe('a labeled transition draws into renderGrid/renderAscii', () => {
  it('centers a short label inside the transition’s own rect', () => {
    const plan = new FloorPlan({ cols: 7, rows: 5 });
    plan.addTransition(1, 1, 5, 3, 'other', 'hi');
    // A 5-wide, 3-tall area starting at (1,1): a 2-char label centers
    // horizontally at x=2 (floor((5-2)/2)=1, +1), vertically at y=2
    // (floor((3-1)/2)=1, +1) — same centering math as room labels.
    const grid = renderGrid(plan);
    expect(grid[2][2]).toEqual(['h', 'text']);
    expect(grid[2][3]).toEqual(['i', 'text']);
  });

  it('never overwrites a wall glyph already drawn in the area', () => {
    const plan = new FloorPlan({ cols: 6, rows: 6 });
    plan.addRoom(0, 0, 4, 4);
    // A 1x1 transition exactly on the room's corner: centering a 1-char
    // label in a 1x1 rect always lands on that same single cell, so
    // this is a genuine collision, not just a nearby placement.
    plan.addTransition(0, 0, 1, 1, 'other', 'X');
    const grid = renderGrid(plan);
    expect(grid[0][0]).toEqual(['┌', 'wall']); // wall glyph wins, label never lands here
  });

  it('a transition with no label leaves the area untouched, even alongside a labeled one', () => {
    const plan = new FloorPlan({ cols: 10, rows: 5 });
    plan.addTransition(1, 1, 2, 2, 'other'); // no label
    plan.addTransition(5, 1, 2, 2, 'other', 'Z');
    const grid = renderGrid(plan);
    expect(grid[1][1]).toEqual([' ', 'empty']);
    expect(grid[1][5]).toEqual(['Z', 'text']);
  });

  it('a multi-line label is clipped to the transition’s own width/height', () => {
    const plan = new FloorPlan({ cols: 6, rows: 6 });
    plan.addTransition(0, 0, 2, 1, 'other', 'toolong\nsecond line');
    const grid = renderGrid(plan);
    // Only the first line survives (h=1), clipped to 2 chars (w=2).
    expect(grid[0][0]).toEqual(['t', 'text']);
    expect(grid[0][1]).toEqual(['o', 'text']);
    for (let x = 0; x < 6; x++) {
      for (let y = 1; y < 6; y++) expect(grid[y][x]).toEqual([' ', 'empty']);
    }
  });

  it('renderAscii includes the label text', () => {
    const plan = new FloorPlan({ cols: 8, rows: 4 });
    plan.addTransition(1, 1, 4, 1, 'other', 'DOOR');
    expect(renderAscii(plan)).toContain('DOOR');
  });
});

describe('locations', () => {
  it('centers an odd-width label above its marker', () => {
    const plan = new FloorPlan({ cols: 12, rows: 6 });
    plan.addLocation(6, 3, 'HAVEN', '@', 'above');
    expect(renderAscii(plan)).toBe('\n\n    HAVEN\n      @\n');
    expect(renderGrid(plan)[3][6]).toEqual(['@', 'location']);
  });

  it('centers an even-width label below its marker', () => {
    const plan = new FloorPlan({ cols: 12, rows: 6 });
    plan.addLocation(6, 2, 'KEEP', '#', 'below');
    expect(renderAscii(plan)).toBe('\n\n      #\n    KEEP\n');
  });

  it('renders a forced multiline label as a centered block above the marker', () => {
    const plan = new FloorPlan({ cols: 12, rows: 7 });
    plan.addLocation(6, 4, 'OLD\nKEEP', '@', 'above');
    expect(renderAscii(plan)).toBe('\n\n     OLD\n    KEEP\n      @\n');
  });

  it('draws over terrain but remains below explicit paint', () => {
    const plan = new FloorPlan({ cols: 12, rows: 6 });
    plan.addSegment(1, 3, 10, 3);
    plan.addLocation(6, 3, 'PORT', '@', 'above');
    let grid = renderGrid(plan);
    expect(grid[3][6]).toEqual(['@', 'location']);
    plan.setPaint(6, 3, '~');
    grid = renderGrid(plan);
    expect(grid[3][6]).toEqual(['~', 'paint']);
  });
});

describe('painted cells (the Brush) always win, in renderGrid/renderAscii', () => {
  it('a painted cell on otherwise-blank ground shows its glyph as KIND_PAINT', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.setPaint(2, 2, '~');
    const grid = renderGrid(plan);
    expect(grid[2][2]).toEqual(['~', 'paint']);
  });

  it('overwrites a wall glyph', () => {
    const plan = new FloorPlan({ cols: 6, rows: 6 });
    plan.addRoom(0, 0, 4, 4);
    plan.setPaint(0, 0, 'X'); // the room's own corner
    expect(renderGrid(plan)[0][0]).toEqual(['X', 'paint']);
  });

  it('overwrites a door glyph', () => {
    const plan = new FloorPlan({ cols: 6, rows: 6 });
    plan.addRoom(0, 0, 4, 4);
    plan.toggleDoor(2, 0);
    plan.setPaint(2, 0, 'X');
    expect(renderGrid(plan)[0][2]).toEqual(['X', 'paint']);
  });

  it('overwrites a room label glyph', () => {
    const plan = new FloorPlan({ cols: 9, rows: 5, name: 'floor0' });
    plan.addRoom(0, 0, 9, 5, 'AB');
    // "AB" centers at row 2, cols 3-4 (see the single-room render test above).
    plan.setPaint(3, 2, 'X');
    expect(renderGrid(plan)[2][3]).toEqual(['X', 'paint']);
  });

  it('overwrites a transition label glyph', () => {
    const plan = new FloorPlan({ cols: 7, rows: 5 });
    plan.addTransition(1, 1, 5, 3, 'other', 'hi');
    plan.setPaint(2, 2, 'X'); // where 'h' would otherwise land
    expect(renderGrid(plan)[2][2]).toEqual(['X', 'paint']);
  });

  it('renderAscii includes the painted glyph', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.setPaint(2, 2, '~');
    expect(renderAscii(plan)).toContain('~');
  });

  it('a cell with no paint is unaffected', () => {
    const plan = new FloorPlan({ cols: 5, rows: 5 });
    plan.addRoom(0, 0, 4, 4);
    const before = renderGrid(plan);
    plan.setPaint(4, 4, '~'); // outside the room, elsewhere on the grid
    const after = renderGrid(plan);
    expect(after[0][0]).toEqual(before[0][0]); // the room's own wall corner, untouched
  });
});

describe('charForMasks: the single/double wall-weight lookup', () => {
  it('falls back to the pure-single table when there is no double at all', () => {
    expect(charForMasks(0, 0)).toBe(' ');
    expect(charForMasks(UP | RIGHT | DOWN | LEFT, 0)).toBe('┼');
    expect(charForMasks(RIGHT | DOWN, 0)).toBe('┌');
  });

  it('uses the pure-double table, including approximated stubs, when there is no single at all', () => {
    expect(charForMasks(0, LEFT | RIGHT)).toBe('═');
    expect(charForMasks(0, UP | DOWN)).toBe('║');
    expect(charForMasks(0, UP)).toBe('║'); // no dedicated double stub glyph exists
    expect(charForMasks(0, RIGHT)).toBe('═');
    expect(charForMasks(0, RIGHT | DOWN)).toBe('╔');
    expect(charForMasks(0, LEFT | DOWN)).toBe('╗');
    expect(charForMasks(0, RIGHT | UP)).toBe('╚');
    expect(charForMasks(0, LEFT | UP)).toBe('╝');
    expect(charForMasks(0, UP | RIGHT | DOWN | LEFT)).toBe('╬');
  });

  it('returns every genuine Unicode single/double mixed-junction character', () => {
    expect(charForMasks(DOWN, RIGHT)).toBe('╒');
    expect(charForMasks(RIGHT, DOWN)).toBe('╓');
    expect(charForMasks(DOWN, LEFT)).toBe('╕');
    expect(charForMasks(LEFT, DOWN)).toBe('╖');
    expect(charForMasks(UP, RIGHT)).toBe('╘');
    expect(charForMasks(RIGHT, UP)).toBe('╙');
    expect(charForMasks(UP, LEFT)).toBe('╛');
    expect(charForMasks(LEFT, UP)).toBe('╜');
    expect(charForMasks(UP | DOWN, RIGHT)).toBe('╞');
    expect(charForMasks(RIGHT, UP | DOWN)).toBe('╟');
    expect(charForMasks(UP | DOWN, LEFT)).toBe('╡');
    expect(charForMasks(LEFT, UP | DOWN)).toBe('╢');
    expect(charForMasks(DOWN, LEFT | RIGHT)).toBe('╤');
    expect(charForMasks(LEFT | RIGHT, DOWN)).toBe('╥');
    expect(charForMasks(UP, LEFT | RIGHT)).toBe('╧');
    expect(charForMasks(LEFT | RIGHT, UP)).toBe('╨');
    expect(charForMasks(UP | DOWN, LEFT | RIGHT)).toBe('╪');
    expect(charForMasks(LEFT | RIGHT, UP | DOWN)).toBe('╫');
  });

  it('rounds an unrepresentable split (e.g. 3 sides single, 1 double) up to the double style', () => {
    // UP|DOWN|LEFT single plus RIGHT double has no dedicated glyph (the
    // mixed set only covers a clean single-axis/double-axis split) —
    // combined, all 4 directions are present, rounded to the double cross.
    expect(charForMasks(UP | DOWN | LEFT, RIGHT)).toBe('╬');
  });
});

describe('single/double wall style: Room and WallSegment', () => {
  it('a lone double-style room renders entirely in double box-drawing glyphs', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4, '', 'double');
    expect(renderAscii(plan)).toBe('╔═════╗\n║     ║\n║     ║\n╚═════╝\n');
  });

  it('a lone single-style room is unaffected (explicit default)', () => {
    const plan = new FloorPlan({ cols: 10, rows: 6 });
    plan.addRoom(0, 0, 7, 4, '', 'single');
    expect(renderAscii(plan)).toBe('┌─────┐\n│     │\n│     │\n└─────┘\n');
  });

  it('two double-style rooms sharing an edge produce a pure-double junction', () => {
    const plan = new FloorPlan({ cols: 16, rows: 6 });
    plan.addRoom(0, 0, 7, 4, '', 'double');
    plan.addRoom(6, 0, 7, 4, '', 'double');
    expect(renderAscii(plan)).toBe('╔═════╦═════╗\n║     ║     ║\n║     ║     ║\n╚═════╩═════╝\n');
  });

  it('a double-style wall segment renders as a double line', () => {
    const plan = new FloorPlan({ cols: 10, rows: 4 });
    plan.addSegment(1, 1, 6, 1, 'double');
    const lines = renderAscii(plan).split('\n');
    expect(lines[1]).toBe(' ══════');
  });

  it('a double room next to a single wall segment produces a real mixed T-junction glyph', () => {
    // The room's right edge (x=4) is an interior cell at y=1 (not a
    // corner), contributing UP|DOWN double; the attached single segment
    // starts at the same cell going right, contributing RIGHT single —
    // together, exactly Unicode's "VERTICAL DOUBLE AND RIGHT SINGLE".
    const plan = new FloorPlan({ cols: 12, rows: 4 });
    plan.addRoom(0, 0, 5, 4, '', 'double');
    plan.addSegment(4, 1, 7, 1, 'single');
    const grid = renderGrid(plan);
    expect(grid[1][4]).toEqual(['╟', 'wall']);
  });

  it('a double wall meeting a single wall at a right angle produces a real mixed corner glyph', () => {
    // The double horizontal segment's end cell contributes LEFT double;
    // the single vertical segment's start cell (same point) contributes
    // DOWN single — together, "DOWN SINGLE AND LEFT DOUBLE".
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addSegment(0, 5, 4, 5, 'double');
    plan.addSegment(4, 5, 4, 9, 'single');
    const grid = renderGrid(plan);
    expect(grid[5][4]).toEqual(['╕', 'wall']);
  });

  it('wallMasks routes single/double contributions to separate grids, and double wins an exact overlap', () => {
    const plan = new FloorPlan({ cols: 10, rows: 4 });
    plan.addSegment(2, 1, 6, 1, 'single');
    plan.addSegment(2, 1, 6, 1, 'double'); // exactly overlapping, opposite style
    const { masks, doubleMasks } = wallMasks(plan);
    for (let x = 2; x <= 6; x++) {
      expect(masks[1][x]).toBe(0); // fully claimed by the double grid
    }
    expect(doubleMasks[1][3]).toBe(LEFT | RIGHT);
    expect(renderAscii(plan).split('\n')[1]).toBe('  ═════');
  });

  it('round-trips a room and segment style through toDict/fromDict', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    const room = plan.addRoom(0, 0, 5, 4, '', 'double');
    const segment = plan.addSegment(0, 6, 4, 6, 'double');
    const restored = FloorPlan.fromDict(plan.toDict());
    expect(restored.getRoom(room.id).style).toBe('double');
    expect(restored.getSegment(segment.id).style).toBe('double');
  });

  it('defaults an old save file with no style field to single', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addRoom(0, 0, 5, 4);
    const dict = plan.toDict();
    delete dict.rooms[0].style;
    const restored = FloorPlan.fromDict(dict);
    expect(restored.rooms[0].style).toBe('single');
  });
});
