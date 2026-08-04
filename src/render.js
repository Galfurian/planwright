/**
 * Render the object model into a character grid / Unicode box-drawing text.
 * Ports src/planwright/render.py exactly. Walls are composed as direction
 * bitmasks per cell; overlapping rooms and segments OR together, which is
 * what produces the junction characters (├ ┬ ┼ ...) automatically wherever
 * rooms share an edge.
 */

import { UP, RIGHT, DOWN, LEFT, codePoints } from './model.js';

const MASK_TO_CHAR = new Map([
  [0, ' '],
  [UP, '╵'],
  [RIGHT, '╶'],
  [DOWN, '╷'],
  [LEFT, '╴'],
  [UP | DOWN, '│'],
  [LEFT | RIGHT, '─'],
  [RIGHT | DOWN, '┌'],
  [LEFT | DOWN, '┐'],
  [RIGHT | UP, '└'],
  [LEFT | UP, '┘'],
  [RIGHT | DOWN | LEFT, '┬'],
  [UP | DOWN | LEFT, '┤'],
  [UP | RIGHT | LEFT, '┴'],
  [UP | RIGHT | DOWN, '├'],
  [UP | RIGHT | DOWN | LEFT, '┼'],
]);

/** Pure double-line walls (a 'double'-style room/segment, with no single
 * wall sharing any of its cells) — same key shapes as MASK_TO_CHAR, the
 * double-weight glyph for each. Unicode has no dedicated single-direction
 * double "stub" character (the light set's ╴╵╶╷ have no double
 * counterpart), so a lone double stub is approximated by the straight
 * double line for that axis (║ for a vertical stub, ═ for a horizontal
 * one) — visually the closest available glyph. */
const MASK_TO_CHAR_DOUBLE = new Map([
  [UP, '║'],
  [RIGHT, '═'],
  [DOWN, '║'],
  [LEFT, '═'],
  [UP | DOWN, '║'],
  [LEFT | RIGHT, '═'],
  [RIGHT | DOWN, '╔'],
  [LEFT | DOWN, '╗'],
  [RIGHT | UP, '╚'],
  [LEFT | UP, '╝'],
  [RIGHT | DOWN | LEFT, '╦'],
  [UP | DOWN | LEFT, '╣'],
  [UP | RIGHT | LEFT, '╩'],
  [UP | RIGHT | DOWN, '╠'],
  [UP | RIGHT | DOWN | LEFT, '╬'],
]);

/** Genuine single/double mixed-weight junctions: Unicode's own "BOX
 * DRAWINGS ... SINGLE AND ... DOUBLE" characters, which only exist where
 * one full axis is single and the other full axis is double (a corner,
 * a T, or a cross) — never a straight run split single/double along one
 * axis, which has no representable glyph (see charForMasks' fallback).
 * Keyed by `${singleMask}:${doubleMask}`. Deliberately excludes every
 * mixed *light/heavy* (bold) character per an explicit instruction: only
 * single/double mixing is in scope. */
const MIXED_CHAR = new Map([
  [`${DOWN}:${RIGHT}`, '╒'],
  [`${RIGHT}:${DOWN}`, '╓'],
  [`${DOWN}:${LEFT}`, '╕'],
  [`${LEFT}:${DOWN}`, '╖'],
  [`${UP}:${RIGHT}`, '╘'],
  [`${RIGHT}:${UP}`, '╙'],
  [`${UP}:${LEFT}`, '╛'],
  [`${LEFT}:${UP}`, '╜'],
  [`${UP | DOWN}:${RIGHT}`, '╞'],
  [`${RIGHT}:${UP | DOWN}`, '╟'],
  [`${UP | DOWN}:${LEFT}`, '╡'],
  [`${LEFT}:${UP | DOWN}`, '╢'],
  [`${DOWN}:${LEFT | RIGHT}`, '╤'],
  [`${LEFT | RIGHT}:${DOWN}`, '╥'],
  [`${UP}:${LEFT | RIGHT}`, '╧'],
  [`${LEFT | RIGHT}:${UP}`, '╨'],
  [`${UP | DOWN}:${LEFT | RIGHT}`, '╪'],
  [`${LEFT | RIGHT}:${UP | DOWN}`, '╫'],
]);

/** The wall glyph for a cell given its single-style direction bitmask and
 * its double-style one. The two never share a direction by the time this
 * is called (see wallMasks' de-dup) — the same physical cell can still
 * mix styles across *different* directions, e.g. a single-style room
 * meeting a double-style one at a shared corner. */
export function charForMasks(mask, doubleMask) {
  if (doubleMask === 0) return MASK_TO_CHAR.get(mask) ?? '+';
  if (mask === 0) return MASK_TO_CHAR_DOUBLE.get(doubleMask) ?? '+';
  const mixed = MIXED_CHAR.get(`${mask}:${doubleMask}`);
  if (mixed !== undefined) return mixed;
  // No single glyph represents this exact split (e.g. three sides of a
  // cross meet single and the fourth meets double, or a straight run is
  // single on one half and double on the other) — round the whole
  // junction up to the double style, the more visually prominent one,
  // rather than silently drop one side's walls.
  const combined = mask | doubleMask;
  return MASK_TO_CHAR_DOUBLE.get(combined) ?? MASK_TO_CHAR.get(combined) ?? '+';
}

export const KIND_EMPTY = 'empty';
export const KIND_WALL = 'wall';
export const KIND_DOOR = 'door';
export const KIND_TEXT = 'text';
export const KIND_LOCATION = 'location';
export const KIND_PAINT = 'paint';

export function newMaskGrid(cols, rows) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

export function addHline(masks, y, x1, x2) {
  for (let x = x1; x < x2; x++) {
    masks[y][x] |= RIGHT;
    masks[y][x + 1] |= LEFT;
  }
}

export function addVline(masks, x, y1, y2) {
  for (let y = y1; y < y2; y++) {
    masks[y][x] |= DOWN;
    masks[y + 1][x] |= UP;
  }
}

export function addRoomWalls(masks, room) {
  addHline(masks, room.y, room.x, room.right);
  addHline(masks, room.bottom, room.x, room.right);
  addVline(masks, room.x, room.y, room.bottom);
  addVline(masks, room.right, room.y, room.bottom);
}

export function addSegmentWalls(masks, segment) {
  if (segment.y1 === segment.y2) {
    addHline(masks, segment.y1, segment.x1, segment.x2);
  } else {
    addVline(masks, segment.x1, segment.y1, segment.y2);
  }
}

/** Two parallel bitmask grids — single-style walls and double-style ones
 * — built by routing each room/segment to whichever grid matches its own
 * `style`, via the same generic addRoomWalls/addSegmentWalls helpers
 * either way. A direction claimed by both (two independently-styled
 * walls overlapping the same cell/direction, an unusual but possible
 * layout) has double win, since a cell can't render both a single and a
 * double dash in the same direction at once. */
export function wallMasks(plan) {
  const masks = newMaskGrid(plan.cols, plan.rows);
  const doubleMasks = newMaskGrid(plan.cols, plan.rows);
  for (const room of plan.rooms) {
    addRoomWalls(room.style === 'double' ? doubleMasks : masks, room);
  }
  for (const segment of plan.segments) {
    addSegmentWalls(segment.style === 'double' ? doubleMasks : masks, segment);
  }
  for (let y = 0; y < plan.rows; y++) {
    for (let x = 0; x < plan.cols; x++) {
      masks[y][x] &= ~doubleMasks[y][x];
    }
  }
  return { masks, doubleMasks };
}

/**
 * Faithful port of the specific slice of Python's `textwrap.TextWrapper`
 * that `label_layout` actually invokes:
 * `textwrap.wrap(text, width, break_long_words=True, break_on_hyphens=False)`
 * — which leaves `expand_tabs`, `replace_whitespace`, and `drop_whitespace`
 * at their (true) defaults. A naive `.split(/\s+/)`-based word-packer,
 * tried first, was wrong in two verified ways:
 *
 * 1. Python expands tabs (`str.expandtabs(8)`) and treats the resulting
 *    run of spaces as real width-consuming content, not a collapsed
 *    single separator — `textwrap.wrap('A \tA', width=3, ...)` returns
 *    `['A', 'A']`, not `['A A']`, because the tab expands to 6 more
 *    spaces before the second "A", which doesn't fit in width 3.
 * 2. Python's tab-expansion/whitespace-splitting only treats the ASCII
 *    whitespace set (`\t\n\v\f\r `) as separators — NOT U+00A0
 *    (non-breaking space) — while JS's `\s` in a regex matches U+00A0.
 *    So "A A" (with a literal U+00A0 between the letters) is *one* unbreakable chunk in Python, not two words.
 */

const ASCII_WHITESPACE = new Set([' ', '\t', '\n', '\v', '\f', '\r']);

/** Python's `str.expandtabs(tabsize)`: each tab advances to the next
 * tabsize-column boundary. Operates on code points (a column is one
 * character, not one UTF-16 unit) — `label_layout` always calls this with
 * single-line text (already split on '\n'), so column never needs to
 * reset mid-string. */
function expandTabs(text, tabsize = 8) {
  let column = 0;
  const out = [];
  for (const ch of codePoints(text)) {
    if (ch === '\t') {
      const spaces = tabsize - (column % tabsize);
      for (let i = 0; i < spaces; i++) out.push(' ');
      column += spaces;
    } else {
      out.push(ch);
      column += 1;
    }
  }
  return out.join('');
}

/** Python's `_munge_whitespace`: expand tabs, then replace every
 * remaining ASCII-whitespace character with a plain space. Deliberately
 * does *not* touch U+00A0 or other Unicode spaces — matching Python's
 * `_whitespace` set exactly, not JS's Unicode-aware `\s`. */
function mungeWhitespace(text) {
  return codePoints(expandTabs(text))
    .map((ch) => (ASCII_WHITESPACE.has(ch) ? ' ' : ch))
    .join('');
}

/** Python's `_split` in `break_on_hyphens=False` mode: split into chunks
 * of alternating non-space/space runs, keeping the whitespace chunks
 * (not discarding them) — they still occupy width when a line is built. */
function splitChunks(text) {
  return text.split(/( +)/).filter((chunk) => chunk.length > 0);
}

/** Python checks "is this chunk all whitespace" with the *generic*
 * `str.strip() == ''`, which — unlike the ASCII-only split step — does
 * treat U+00A0 as whitespace. JS's `.trim()` does too (verified). This
 * mismatch between the two whitespace definitions is exactly what makes
 * an isolated U+00A0 forced onto its own broken-off line vanish (see the
 * "drop it" comment below): the char isn't a split *separator*, but once
 * alone it reads as an all-whitespace *chunk* and gets dropped. */
function isWhitespaceChunk(chunk) {
  return chunk.trim() === '';
}

/** Faithful port of Python's `_wrap_chunks` for the
 * `break_long_words=True, drop_whitespace=True` case (the only
 * combination `label_layout` uses) — no indentation, no placeholder
 * truncation, since `label_layout` never sets those. */
function wrapChunks(chunks, width) {
  const lines = [];
  const queue = [...chunks];
  while (queue.length) {
    let curLine = [];
    let curLen = 0;

    // Leading whitespace is dropped on continuation lines only — never
    // on the very first line of the label.
    if (isWhitespaceChunk(queue[0]) && lines.length > 0) {
      queue.shift();
      if (queue.length === 0) break;
    }

    while (queue.length) {
      const chunkLen = codePoints(queue[0]).length;
      if (curLen + chunkLen <= width) {
        curLine.push(queue.shift());
        curLen += chunkLen;
      } else {
        break;
      }
    }

    // The chunk blocking us is too big for *any* line (not just the
    // remaining space on this one) — hard-break it, same rule
    // `break_long_words` applies to ordinary words.
    if (queue.length && codePoints(queue[0]).length > width) {
      const spaceLeft = Math.max(1, width - curLen);
      const chunkCps = codePoints(queue[0]);
      const piece = chunkCps.slice(0, spaceLeft).join('');
      const rest = chunkCps.slice(spaceLeft).join('');
      curLine.push(piece);
      curLen += codePoints(piece).length;
      if (rest) {
        queue[0] = rest;
      } else {
        queue.shift();
      }
    }

    // Trailing whitespace is always dropped — including a lone
    // whitespace piece broken off above, which can empty curLine
    // entirely (matching Python: that iteration silently produces no
    // output line, e.g. an isolated U+00A0 forced onto its own line).
    if (curLine.length && isWhitespaceChunk(curLine[curLine.length - 1])) {
      curLine.pop();
    }

    if (curLine.length) lines.push(curLine.join(''));
  }
  return lines;
}

function wordWrap(text, width) {
  return wrapChunks(splitChunks(mungeWhitespace(text)), width);
}

/** Return [x, y, line] placements for the room's label, centered inside it. */
export function labelLayout(room) {
  const innerW = room.w - 2;
  const innerH = room.h - 2;
  if (!room.label || innerW < 1 || innerH < 1) return [];
  let lines = [];
  for (const raw of room.label.split('\n')) {
    if (codePoints(raw).length <= innerW) {
      lines.push(raw);
    } else {
      lines.push(...wordWrap(raw, innerW));
    }
  }
  lines = lines.slice(0, innerH);
  const startY = room.y + 1 + Math.max(0, Math.floor((innerH - lines.length) / 2));
  const placements = [];
  lines.forEach((line, index) => {
    const clippedCps = codePoints(line).slice(0, innerW);
    const clipped = clippedCps.join('');
    const startX = room.x + 1 + Math.max(0, Math.floor((innerW - clippedCps.length) / 2));
    placements.push([startX, startY + index, clipped]);
  });
  return placements;
}

/** Places `line` starting at (x, y), overwriting whatever was there —
 * except the line's *own* space characters, which are skipped so a
 * label with gaps doesn't blank out unrelated content it merely passes
 * over. It does NOT check what's already in the target cell: for rooms
 * this never matters (labelLayout()'s own -2 inset keeps a label
 * geometrically off the room's border, so it can never reach a wall
 * cell in the first place) and for notes, overwriting is simply
 * correct — a note dropped on a cell is expected to show its own text
 * there. transitionLabelLayout()'s own placements, below, deliberately
 * do NOT go through this function for exactly that reason. */
function placeText(grid, x, y, line) {
  const rows = grid.length;
  const cols = rows ? grid[0].length : 0;
  if (!(y >= 0 && y < rows)) return;
  codePoints(line).forEach((char, dx) => {
    if (char === ' ') return;
    const xx = x + dx;
    if (xx >= 0 && xx < cols) grid[y][xx] = [char, KIND_TEXT];
  });
}

/** Return [x, y, line] placements for a transition's label, centered
 * inside its own rect — same shape as labelLayout() above, but without
 * word-wrap (a transition's label is short, free-form editor metadata,
 * not a room name), just newline-splitting, clipping, and centering. */
export function transitionLabelLayout(spot) {
  if (!spot.label) return [];
  const lines = spot.label.split('\n').slice(0, spot.h);
  const startY = spot.y + Math.max(0, Math.floor((spot.h - lines.length) / 2));
  const placements = [];
  lines.forEach((line, index) => {
    const clippedCps = codePoints(line).slice(0, spot.w);
    const clipped = clippedCps.join('');
    const startX = spot.x + Math.max(0, Math.floor((spot.w - clippedCps.length) / 2));
    placements.push([startX, startY + index, clipped]);
  });
  return placements;
}

/** Like placeText(), but skips any cell that isn't already blank —
 * unlike a room label or a note, a transition very often deliberately
 * covers real structure (a doorway, a stretch of wall) that its label
 * shouldn't blot out; the label only fills in the gaps. */
function placeTextOverBlankOnly(grid, x, y, line) {
  const rows = grid.length;
  const cols = rows ? grid[0].length : 0;
  if (!(y >= 0 && y < rows)) return;
  codePoints(line).forEach((char, dx) => {
    if (char === ' ') return;
    const xx = x + dx;
    if (xx >= 0 && xx < cols && grid[y][xx][0] === ' ') grid[y][xx] = [char, KIND_TEXT];
  });
}

export function renderGrid(plan) {
  const grid = Array.from({ length: plan.rows }, () =>
    Array.from({ length: plan.cols }, () => [' ', KIND_EMPTY]),
  );
  const { masks, doubleMasks } = wallMasks(plan);
  for (let y = 0; y < plan.rows; y++) {
    for (let x = 0; x < plan.cols; x++) {
      if (masks[y][x] || doubleMasks[y][x]) {
        grid[y][x] = [charForMasks(masks[y][x], doubleMasks[y][x]), KIND_WALL];
      }
    }
  }
  for (const door of plan.doors) {
    const cell = plan.doorCell(door);
    if (cell !== null) {
      const [x, y] = cell;
      if (x >= 0 && x < plan.cols && y >= 0 && y < plan.rows) {
        grid[y][x] = ['#', KIND_DOOR];
      }
    }
  }
  for (const room of plan.rooms) {
    for (const [x, y, line] of labelLayout(room)) placeText(grid, x, y, line);
  }
  for (const note of plan.notes) {
    note.lines().forEach((line, dy) => placeText(grid, note.x, note.y + dy, line));
  }
  for (const spot of plan.transitions) {
    for (const [x, y, line] of transitionLabelLayout(spot)) {
      placeTextOverBlankOnly(grid, x, y, line);
    }
  }
  // Locations are deliberate map annotations, so their label and marker
  // sit above walls, room text, notes, and transition labels. Paint stays
  // the sole topmost layer and can still intentionally replace them.
  for (const location of plan.locations) {
    const rows = grid.length;
    const cols = rows ? grid[0].length : 0;
    for (const [labelX, labelY, line] of location.labelPlacements()) {
      if (labelY >= 0 && labelY < rows) {
        codePoints(line).forEach((char, dx) => {
          if (char === ' ') return;
          const x = labelX + dx;
          if (x >= 0 && x < cols) grid[labelY][x] = [char, KIND_LOCATION];
        });
      }
    }
    if (location.x >= 0 && location.x < plan.cols && location.y >= 0 && location.y < plan.rows) {
      grid[location.y][location.x] = [location.symbol, KIND_LOCATION];
    }
  }
  // Paint is the topmost layer, by design (confirmed with the user):
  // a brush stamp always wins over a wall/door/room-label/note/location/
  // transition-label already drawn at that cell, unlike every other
  // placement above.
  for (const [key, char] of plan.paint) {
    const [x, y] = key.split(',').map(Number);
    if (y >= 0 && y < plan.rows && x >= 0 && x < plan.cols) {
      grid[y][x] = [char, KIND_PAINT];
    }
  }
  return grid;
}

export function renderAscii(plan) {
  const grid = renderGrid(plan);
  const lines = grid.map((row) =>
    row
      .map(([char]) => char)
      .join('')
      .replace(/\s+$/, ''),
  );
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return `${lines.join('\n')}\n`;
}
