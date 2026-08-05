import { transitionTargetStatus } from './model.js';

/** The one shared layout-metrics source for the Overmap grid — the pixel
 * size of one grid cell, mirrored into CSS custom properties
 * (--overmap-cell-w/h, the same way --cell-w/--cell-h already work for
 * the main grid) in app.js. Every cell in the padded bounding box is a
 * real, bordered DOM element sized from this constant, so there is no
 * separate pixel formula (for cell borders, hit-testing, or drop
 * targets) that could ever drift out of sync with it — the browser's own
 * layout is the only source of truth for where a cell actually is. */
export const OVERMAP_CELL_WIDTH = 160;
export const OVERMAP_CELL_HEIGHT = 160;

const ENDPOINT_CLEARANCE = 8;
const HANDLE_MIN = 20;
const HANDLE_MAX = 120;
const HANDLE_FRACTION = 0.4;

// ------------------------------------------------------- coordinates

export function computeOvermapBounds(project) {
  const cols = project.maps.map((plan) => plan.overmapCol);
  const rows = project.maps.map((plan) => plan.overmapRow);
  return {
    minCol: Math.min(...cols),
    maxCol: Math.max(...cols),
    minRow: Math.min(...rows),
    maxRow: Math.max(...rows),
  };
}

/** World (signed, possibly negative/zero) -> 1-indexed CSS grid line —
 * CSS Grid line 0 is invalid and negative lines mean "from the end," not
 * "negative world position," so this always shifts into positive
 * territory, with one line of padding (+2, not +1) reserved for the
 * Overmap's one-empty-cell-per-side border. */
export function worldToDisplay(col, row, bounds) {
  return { displayCol: col - bounds.minCol + 2, displayRow: row - bounds.minRow + 2 };
}

export function displayToWorld(displayCol, displayRow, bounds) {
  return { col: displayCol - 2 + bounds.minCol, row: displayRow - 2 + bounds.minRow };
}

/** The full grid size, in tracks — the bounding box padded by one empty
 * cell on every side, so there's always room to place a new map adjacent
 * to any existing one.
 *
 * Deliberately does not clamp this padding to OVERMAP_COORD_CAP: doing so
 * would require worldToDisplay/displayToWorld's fixed +2/-2 offset to
 * become conditional on whether padding was actually available on each
 * side, complicating already-verified coordinate math for a case that
 * requires a map to sit at the literal ±10,000 boundary — unreachable by
 * normal use, and even if it happened, the padded cell "beyond" the cap
 * is only ever cosmetic: attempting to actually create or move a map
 * into it would still be rejected by Project.moveMap/addMap's own
 * independent domain check (Task 1), which is the real, authoritative
 * gate. If this ever needs tightening, clamp bounds.minCol - 1/
 * bounds.maxCol + 1 (and the row equivalents) to ±OVERMAP_COORD_CAP here
 * and adjust worldToDisplay/displayToWorld to use the clamped values
 * instead of the fixed ±1. */
export function overmapGridDimensions(bounds) {
  return {
    gridCols: bounds.maxCol - bounds.minCol + 3,
    gridRows: bounds.maxRow - bounds.minRow + 3,
  };
}

// -------------------------------------------------------- connectors

/** { mapA, mapB, aToB, bToA, total } for every pair of maps connected by
 * at least one resolvable transition (transitionTargetStatus === 'ok') —
 * one shared, directional entry per unordered pair, not one per
 * transition and not an undirected merge, so a one-way transition stays
 * visibly one-way while a reciprocal pair still renders as a single
 * clean line. mapA/mapB are ordered by each map's index in project.maps
 * (not alphabetically), so renaming a map can never flip which end is
 * canonically "A." */
export function computeConnectors(project) {
  const indexByName = new Map(project.maps.map((plan, index) => [plan.name, index]));
  const pairs = new Map();
  for (const plan of project.maps) {
    for (const spot of plan.transitions) {
      if (transitionTargetStatus(project, plan, spot).status !== 'ok') continue;
      const sourceIndex = indexByName.get(plan.name);
      const targetIndex = indexByName.get(spot.target);
      const lowIndex = Math.min(sourceIndex, targetIndex);
      const highIndex = Math.max(sourceIndex, targetIndex);
      const key = `${lowIndex},${highIndex}`;
      if (!pairs.has(key)) {
        pairs.set(key, {
          mapA: project.maps[lowIndex].name,
          mapB: project.maps[highIndex].name,
          aToB: 0,
          bToA: 0,
        });
      }
      const entry = pairs.get(key);
      if (sourceIndex === lowIndex) entry.aToB += 1;
      else entry.bToA += 1;
    }
  }
  return Array.from(pairs.values()).map((entry) => ({ ...entry, total: entry.aToB + entry.bToA }));
}

function cardCenter(card) {
  return { x: card.x + card.width / 2, y: card.y + card.height / 2 };
}

/** The dominant center-to-center axis decides left/right vs top/bottom
 * anchoring for the general (curved) case; an exact tie defaults to
 * horizontal (arbitrary but fixed, so results stay deterministic).
 * 'straight' covers every pair a viewer would read as sitting on one
 * literal line — same row, same column, or (since a step of the grid
 * itself isn't square — OVERMAP_CELL_WIDTH != OVERMAP_CELL_HEIGHT) a
 * pixel offset in exactly that cell ratio, which is what an equal
 * column/row step in world coordinates always produces. Those get a
 * straight connector instead of the usual bow — a curve on top of an
 * already-straight line is pure visual noise. */
function chooseAxis(centerA, centerB) {
  const dx = centerB.x - centerA.x;
  const dy = centerB.y - centerA.y;
  if (dx === 0 || dy === 0 || Math.abs(dx) * OVERMAP_CELL_HEIGHT === Math.abs(dy) * OVERMAP_CELL_WIDTH) {
    return 'straight';
  }
  return Math.abs(dy) > Math.abs(dx) ? 'vertical' : 'horizontal';
}

function anchorFor(card, otherCenter, axis) {
  const center = cardCenter(card);
  if (axis === 'straight') return straightAnchorFor(card, otherCenter);
  if (axis === 'horizontal') {
    const onRight = otherCenter.x >= center.x;
    return {
      x: onRight ? card.x + card.width + ENDPOINT_CLEARANCE : card.x - ENDPOINT_CLEARANCE,
      y: center.y,
      normal: onRight ? { x: 1, y: 0 } : { x: -1, y: 0 },
    };
  }
  const onBottom = otherCenter.y >= center.y;
  return {
    x: center.x,
    y: onBottom ? card.y + card.height + ENDPOINT_CLEARANCE : card.y - ENDPOINT_CLEARANCE,
    normal: onBottom ? { x: 0, y: 1 } : { x: 0, y: -1 },
  };
}

/** Where a ray from `card`'s center toward `otherCenter` exits `card`'s
 * own rectangle — the general form of anchorFor's edge-center pick,
 * which is exactly the horizontal/vertical special case of this (dx or
 * dy of 0 lands precisely on an edge-center). `normal` here is the
 * ray's own unit direction rather than a fixed cardinal one, so a
 * control point placed along it (see computeConnectorGeometry) stays on
 * the same line instead of bowing off it — the straight-line case. */
function straightAnchorFor(card, otherCenter) {
  const center = cardCenter(card);
  const dx = otherCenter.x - center.x;
  const dy = otherCenter.y - center.y;
  const length = distance(center, otherCenter);
  const unit = length === 0 ? { x: 0, y: 0 } : { x: dx / length, y: dy / length };
  const scale = Math.min(
    dx === 0 ? Infinity : card.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : card.height / 2 / Math.abs(dy),
  );
  return {
    x: center.x + dx * scale + unit.x * ENDPOINT_CLEARANCE,
    y: center.y + dy * scale + unit.y * ENDPOINT_CLEARANCE,
    normal: unit,
  };
}

function distance(p1, p2) {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/** -> { d, anchorA, anchorB, controlA, controlB, pointAt(t) } for a cubic
 * bezier connecting cardA and cardB (plain {x, y, width, height} pixel
 * rectangles — deliberately not world/display coordinates, so this same
 * function serves both committed card positions and a live drag-preview
 * rectangle). Control points extend along each anchor's own outward
 * normal (not a generic perpendicular offset from the center line) — the
 * standard flowchart/org-chart connector shape. An exactly-aligned pair
 * may legitimately produce a straight line; that's accepted rather than
 * forcing an arbitrary bow. pointAt(t) is exposed alongside the raw `d`
 * string so count-badge placement never needs the DOM-only
 * Element.getPointAtLength(). */
export function computeConnectorGeometry(cardA, cardB) {
  const centerA = cardCenter(cardA);
  const centerB = cardCenter(cardB);
  const axis = chooseAxis(centerA, centerB);
  const anchorA = anchorFor(cardA, centerB, axis);
  const anchorB = anchorFor(cardB, centerA, axis);
  const handleLength = clamp(distance(anchorA, anchorB) * HANDLE_FRACTION, HANDLE_MIN, HANDLE_MAX);
  const controlA = {
    x: anchorA.x + anchorA.normal.x * handleLength,
    y: anchorA.y + anchorA.normal.y * handleLength,
  };
  const controlB = {
    x: anchorB.x + anchorB.normal.x * handleLength,
    y: anchorB.y + anchorB.normal.y * handleLength,
  };
  function pointAt(t) {
    const mt = 1 - t;
    return {
      x:
        mt * mt * mt * anchorA.x +
        3 * mt * mt * t * controlA.x +
        3 * mt * t * t * controlB.x +
        t * t * t * anchorB.x,
      y:
        mt * mt * mt * anchorA.y +
        3 * mt * mt * t * controlA.y +
        3 * mt * t * t * controlB.y +
        t * t * t * anchorB.y,
    };
  }
  const d =
    `M ${anchorA.x} ${anchorA.y} ` +
    `C ${controlA.x} ${controlA.y}, ${controlB.x} ${controlB.y}, ${anchorB.x} ${anchorB.y}`;
  return { d, anchorA, anchorB, controlA, controlB, pointAt };
}
