/**
 * Pure JSON envelope validation and Project (de)serialization — no DOM, no
 * `window`, no filesystem. Ports the envelope handling in
 * src/planwright/ascii_io.py's save_project/load_project. Browser-specific
 * file access (pickers, downloads) lives in browser-files.js instead.
 *
 * Structural validation exists because JS constructors, unlike Python's
 * `Room(**room)`, silently ignore unknown keys and turn missing required
 * keys into `undefined` (which JSON.stringify then drops on the next
 * save) — both are real, verified round-trip-fidelity bugs if unguarded.
 * Every check below runs on the raw parsed JSON, before `Project.fromDict`
 * ever touches it — a malformed file always fails as a `ProjectFormatError`
 * here, never as an unrelated native `TypeError` mid-construction.
 */

import { Project, MAX_CANVAS_DIMENSION, OVERMAP_COORD_CAP, codePoints } from './model.js';

export const FORMAT_V3 = 'floorplan-editor-v3';

export class ProjectFormatError extends Error {}

const VALID_DOOR_EDGES = new Set(['top', 'right', 'bottom', 'left']);
const VALID_WALL_STYLES = new Set(['single', 'double']);
const VALID_LABEL_POSITIONS = new Set(['above', 'below']);

const OBJECT_SCHEMAS = {
  room: {
    required: ['id', 'x', 'y', 'w', 'h'],
    optional: ['label', 'description', 'style'],
    numeric: ['id', 'x', 'y', 'w', 'h'],
    strings: ['label', 'description', 'style'],
  },
  door: {
    required: ['offset'],
    optional: ['room_id', 'edge', 'segment_id'],
    numeric: ['room_id', 'offset', 'segment_id'],
    strings: ['edge'],
  },
  segment: {
    required: ['id', 'x1', 'y1', 'x2', 'y2'],
    optional: ['style'],
    numeric: ['id', 'x1', 'y1', 'x2', 'y2'],
    strings: ['style'],
  },
  note: {
    required: ['id', 'x', 'y', 'text'],
    optional: [],
    numeric: ['id', 'x', 'y'],
    strings: ['text'],
  },
  location: {
    required: ['id', 'x', 'y'],
    optional: ['label', 'description', 'symbol', 'label_position'],
    numeric: ['id', 'x', 'y'],
    strings: ['label', 'description', 'symbol', 'label_position'],
  },
  transition: {
    required: ['id', 'x', 'y'],
    optional: ['w', 'h', 'target', 'label'],
    numeric: ['id', 'x', 'y', 'w', 'h'],
    strings: ['target', 'label'],
  },
  zone: {
    required: ['id', 'x', 'y'],
    optional: ['w', 'h', 'name', 'description'],
    numeric: ['id', 'x', 'y', 'w', 'h'],
    strings: ['name', 'description'],
  },
  paint: {
    required: ['x', 'y', 'char'],
    optional: [],
    numeric: ['x', 'y'],
    strings: ['char'],
  },
};

// Map JSON array key -> the object kind/schema it holds.
const MAP_ARRAYS = {
  rooms: 'room',
  doors: 'door',
  segments: 'segment',
  notes: 'note',
  locations: 'location',
  transitions: 'transition',
  zones: 'zone',
  paint: 'paint',
};

function validateObject(kind, obj, index, mapName) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ProjectFormatError(
      `Map ${JSON.stringify(mapName)}: ${kind}[${index}] is not an object.`,
    );
  }
  const schema = OBJECT_SCHEMAS[kind];
  const allowed = new Set([...schema.required, ...schema.optional]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: ${kind}[${index}] has an unknown field "${key}".`,
      );
    }
  }
  for (const key of schema.required) {
    if (!(key in obj)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: ${kind}[${index}] is missing required field "${key}".`,
      );
    }
  }
  for (const key of schema.numeric) {
    if (key in obj && !Number.isInteger(obj[key])) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: ${kind}[${index}].${key} must be an integer, ` +
          `got ${JSON.stringify(obj[key])}.`,
      );
    }
  }
  for (const key of schema.strings) {
    if (key in obj && typeof obj[key] !== 'string') {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: ${kind}[${index}].${key} must be a string, ` +
          `got ${JSON.stringify(obj[key])}.`,
      );
    }
  }
  if (kind === 'door') {
    const hasRoom = 'room_id' in obj;
    const hasSegment = 'segment_id' in obj;
    if (hasRoom === hasSegment) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: door[${index}] must have exactly one of ` +
          `"room_id" or "segment_id".`,
      );
    }
    if (hasRoom && !VALID_DOOR_EDGES.has(obj.edge)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: door[${index}].edge must be one of ` +
          `"top"/"right"/"bottom"/"left", got ${JSON.stringify(obj.edge)}.`,
      );
    }
    if (hasSegment && 'edge' in obj) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: door[${index}] has "edge", but a segment-anchored ` +
          `door doesn't use one.`,
      );
    }
  }
  if (kind === 'paint' && codePoints(obj.char).length !== 1) {
    throw new ProjectFormatError(
      `Map ${JSON.stringify(mapName)}: paint[${index}].char must be exactly one character, ` +
        `got ${JSON.stringify(obj.char)}.`,
    );
  }
  if (kind === 'location') {
    const symbol = obj.symbol ?? '@';
    if (codePoints(symbol).length !== 1 || /[\r\n]/.test(symbol)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: location[${index}].symbol must be exactly one character, ` +
          `got ${JSON.stringify(symbol)}.`,
      );
    }
    const position = obj.label_position ?? 'above';
    if (!VALID_LABEL_POSITIONS.has(position)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: location[${index}].label_position must be ` +
          `"above" or "below", got ${JSON.stringify(position)}.`,
      );
    }
  }
  if (
    (kind === 'room' || kind === 'segment') &&
    'style' in obj &&
    !VALID_WALL_STYLES.has(obj.style)
  ) {
    throw new ProjectFormatError(
      `Map ${JSON.stringify(mapName)}: ${kind}[${index}].style must be "single" or "double", ` +
        `got ${JSON.stringify(obj.style)}.`,
    );
  }
}

function validateMapEntry(mapEntry, mapIndex) {
  if (mapEntry === null || typeof mapEntry !== 'object' || Array.isArray(mapEntry)) {
    throw new ProjectFormatError(`maps[${mapIndex}] is not an object.`);
  }
  const mapName = mapEntry.name ?? `#${mapIndex}`;
  if ('name' in mapEntry && typeof mapEntry.name !== 'string') {
    throw new ProjectFormatError(`maps[${mapIndex}]'s "name" must be a string.`);
  }
  if (!Number.isInteger(mapEntry.cols)) {
    throw new ProjectFormatError(`Map ${JSON.stringify(mapName)} is missing an integer "cols".`);
  }
  if (!Number.isInteger(mapEntry.rows)) {
    throw new ProjectFormatError(`Map ${JSON.stringify(mapName)} is missing an integer "rows".`);
  }
  const hasCol = 'overmap_col' in mapEntry;
  const hasRow = 'overmap_row' in mapEntry;
  if (hasCol !== hasRow) {
    throw new ProjectFormatError(
      `Map ${JSON.stringify(mapName)}: "overmap_col" and "overmap_row" must both be ` +
        `present or both be absent.`,
    );
  }
  if (hasCol) {
    if (
      !Number.isSafeInteger(mapEntry.overmap_col) ||
      Math.abs(mapEntry.overmap_col) > OVERMAP_COORD_CAP
    ) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: "overmap_col" must be an integer between ` +
          `-${OVERMAP_COORD_CAP} and ${OVERMAP_COORD_CAP}.`,
      );
    }
    if (
      !Number.isSafeInteger(mapEntry.overmap_row) ||
      Math.abs(mapEntry.overmap_row) > OVERMAP_COORD_CAP
    ) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: "overmap_row" must be an integer between ` +
          `-${OVERMAP_COORD_CAP} and ${OVERMAP_COORD_CAP}.`,
      );
    }
  }
  for (const [arrayKey, kind] of Object.entries(MAP_ARRAYS)) {
    const array = mapEntry[arrayKey] ?? [];
    if (!Array.isArray(array)) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(mapName)}: "${arrayKey}" must be an array.`,
      );
    }
    array.forEach((obj, index) => validateObject(kind, obj, index, mapName));
  }
}

/** Checked after construction (load) and before writing (save) — declared
 * cols/rows alone aren't enough, since FloorPlan.fromDict expands them to
 * fit far-away objects (`setCanvasSize`'s `contentExtent()` growth). A file
 * can declare 80x24 but contain a room at x=500, producing a map over the
 * cap only after loading — checking the raw declared numbers would miss
 * that entirely. */
function assertWithinCanvasCap(project) {
  for (const plan of project.maps) {
    if (plan.cols > MAX_CANVAS_DIMENSION || plan.rows > MAX_CANVAS_DIMENSION) {
      throw new ProjectFormatError(
        `Map ${JSON.stringify(plan.name)} is ${plan.cols}x${plan.rows}, over the ` +
          `${MAX_CANVAS_DIMENSION}x${MAX_CANVAS_DIMENSION} limit.`,
      );
    }
  }
}

export function serializeProject(project) {
  assertWithinCanvasCap(project);
  const payload = { format: FORMAT_V3, ...project.toDict() };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function deserializeProject(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    throw new ProjectFormatError(`Invalid JSON: ${error.message}`);
  }
  if (payload === null || typeof payload !== 'object') {
    throw new ProjectFormatError('Invalid project file: expected a JSON object.');
  }
  const formatName = payload.format;
  if (formatName !== FORMAT_V3) {
    throw new ProjectFormatError(
      `Unsupported project format ${JSON.stringify(formatName ?? null)} — re-import the ASCII plan instead.`,
    );
  }
  // font_size must be an integer, not merely finite: Python's own
  // `Project.set` path only ever writes an int (`int(value.strip())`),
  // so no legitimate save ever produces a non-integer here — a fractional
  // value can only come from a hand-edited or corrupted file.
  if ('font_size' in payload && !Number.isInteger(payload.font_size)) {
    throw new ProjectFormatError('"font_size" must be an integer.');
  }
  if (
    'cell_width' in payload &&
    (!Number.isInteger(payload.cell_width) || payload.cell_width < 4 || payload.cell_width > 128)
  ) {
    throw new ProjectFormatError('"cell_width" must be an integer between 4 and 128.');
  }
  if (
    'cell_height' in payload &&
    (!Number.isInteger(payload.cell_height) || payload.cell_height < 4 || payload.cell_height > 128)
  ) {
    throw new ProjectFormatError('"cell_height" must be an integer between 4 and 128.');
  }
  // >= 0.01, not "> 0": this is the one domain for meters_per_cell,
  // matched exactly by the editor's applyGridSettings (Task 2) and the
  // dialog's own min="0.01" hint (Task 5) — a value the codec accepts
  // but the editor would refuse to ever re-apply (e.g. 0.005) is a real
  // bug a loaded project could get stuck with.
  if (
    'meters_per_cell' in payload &&
    payload.meters_per_cell !== null &&
    (typeof payload.meters_per_cell !== 'number' ||
      !Number.isFinite(payload.meters_per_cell) ||
      payload.meters_per_cell < 0.01)
  ) {
    throw new ProjectFormatError('"meters_per_cell" must be at least 0.01, or null.');
  }
  if ('show_scale' in payload && typeof payload.show_scale !== 'boolean') {
    throw new ProjectFormatError('"show_scale" must be a boolean.');
  }
  if (
    'glyph_scale' in payload &&
    (typeof payload.glyph_scale !== 'number' ||
      !Number.isFinite(payload.glyph_scale) ||
      payload.glyph_scale < 0.2 ||
      payload.glyph_scale > 2)
  ) {
    throw new ProjectFormatError('"glyph_scale" must be a number between 0.2 and 2.');
  }
  if ('active' in payload && typeof payload.active !== 'string') {
    throw new ProjectFormatError('"active" must be a string.');
  }
  const maps = payload.maps ?? [];
  if (!Array.isArray(maps)) {
    throw new ProjectFormatError('Invalid project file: "maps" must be an array.');
  }
  maps.forEach((mapEntry, index) => validateMapEntry(mapEntry, index));

  const seenNames = new Set();
  for (const mapEntry of maps) {
    // Matches FloorPlan.fromDict's own default exactly (String(data.name
    // ?? 'floor0')) — two maps that both omit "name" would otherwise both
    // silently become "floor0", which is just as much a collision as two
    // maps declaring the same name explicitly.
    const effectiveName = String(mapEntry.name ?? 'floor0');
    if (seenNames.has(effectiveName)) {
      throw new ProjectFormatError(`Duplicate map name ${JSON.stringify(effectiveName)}.`);
    }
    seenNames.add(effectiveName);
  }
  const seenPositions = new Set();
  for (const mapEntry of maps) {
    if ('overmap_col' in mapEntry) {
      const key = `${mapEntry.overmap_col},${mapEntry.overmap_row}`;
      if (seenPositions.has(key)) {
        throw new ProjectFormatError(
          `Two maps both declare overmap position (${mapEntry.overmap_col}, ` +
            `${mapEntry.overmap_row}).`,
        );
      }
      seenPositions.add(key);
    }
  }

  const project = Project.fromDict(payload);
  assertWithinCanvasCap(project);
  return project;
}
