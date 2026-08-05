import { describe, it, expect } from 'vitest';
import { Project } from '../src/model.js';
import {
  OVERMAP_CELL_WIDTH,
  OVERMAP_CELL_HEIGHT,
  computeOvermapBounds,
  worldToDisplay,
  displayToWorld,
  overmapGridDimensions,
  computeConnectors,
  computeConnectorGeometry,
} from '../src/overmap-geometry.js';

describe('coordinate conversion', () => {
  it('computes the bounding box of all map positions', () => {
    const project = Project.new(10, 10, 'a'); // (0, 0)
    project.addMap('b', 10, 10, { overmapCol: -2, overmapRow: 3 });
    project.addMap('c', 10, 10, { overmapCol: 5, overmapRow: -1 });
    expect(computeOvermapBounds(project)).toEqual({ minCol: -2, maxCol: 5, minRow: -1, maxRow: 3 });
  });

  it('worldToDisplay/displayToWorld round-trip and shift into positive 1-indexed CSS grid lines', () => {
    const bounds = { minCol: -2, maxCol: 5, minRow: -1, maxRow: 3 };
    const display = worldToDisplay(-2, -1, bounds); // the min corner
    expect(display).toEqual({ displayCol: 2, displayRow: 2 }); // never 0 or negative
    expect(displayToWorld(display.displayCol, display.displayRow, bounds)).toEqual({
      col: -2,
      row: -1,
    });
  });

  it('overmapGridDimensions pads the bounding box by one empty cell on every side', () => {
    const bounds = { minCol: 0, maxCol: 2, minRow: 0, maxRow: 1 };
    expect(overmapGridDimensions(bounds)).toEqual({ gridCols: 5, gridRows: 4 });
  });
});

describe('computeConnectors', () => {
  it('a one-way transition produces aToB > 0 and bToA === 0', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    project.getMap('a').addTransition(0, 0, 1, 1, 'b');
    const [connector] = computeConnectors(project);
    expect(connector.mapA).toBe('a');
    expect(connector.mapB).toBe('b');
    expect(connector.aToB).toBe(1);
    expect(connector.bToA).toBe(0);
    expect(connector.total).toBe(1);
  });

  it('a reciprocal pair (A->B and B->A) merges into one connector with both counts', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    project.getMap('a').addTransition(0, 0, 1, 1, 'b');
    project.getMap('b').addTransition(0, 0, 1, 1, 'a');
    const connectors = computeConnectors(project);
    expect(connectors.length).toBe(1);
    expect(connectors[0].aToB).toBe(1);
    expect(connectors[0].bToA).toBe(1);
    expect(connectors[0].total).toBe(2);
  });

  it('multiple transitions in the same direction increment that direction’s count', () => {
    const project = Project.new(10, 10, 'a');
    project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    const plan = project.getMap('a');
    plan.addTransition(0, 0, 1, 1, 'b');
    plan.addTransition(2, 2, 1, 1, 'b');
    const [connector] = computeConnectors(project);
    expect(connector.aToB).toBe(2);
    expect(connector.total).toBe(2);
  });

  it('excludes empty/missing/self targets entirely', () => {
    const project = Project.new(10, 10, 'a');
    const plan = project.getMap('a');
    plan.addTransition(0, 0, 1, 1, ''); // empty
    plan.addTransition(2, 2, 1, 1, 'nope'); // missing
    plan.addTransition(4, 4, 1, 1, 'a'); // self
    expect(computeConnectors(project)).toEqual([]);
  });

  it('orders mapA/mapB by project.maps index, not alphabetically, and survives a rename', () => {
    const project = Project.new(10, 10, 'zzz'); // index 0, alphabetically last
    project.addMap('aaa', 10, 10, { overmapCol: 1, overmapRow: 0 }); // index 1, alphabetically first
    project.getMap('aaa').addTransition(0, 0, 1, 1, 'zzz');
    let [connector] = computeConnectors(project);
    expect(connector.mapA).toBe('zzz'); // index 0, despite being alphabetically last
    expect(connector.mapB).toBe('aaa');
    project.renameMap('zzz', 'mmm'); // rename shouldn't change index order
    [connector] = computeConnectors(project);
    expect(connector.mapA).toBe('mmm');
    expect(connector.mapB).toBe('aaa');
  });
});

describe('computeConnectorGeometry', () => {
  function card(x, y) {
    return { x, y, width: OVERMAP_CELL_WIDTH, height: OVERMAP_CELL_HEIGHT };
  }

  it('anchors on left/right edges when horizontal separation dominates', () => {
    const geometry = computeConnectorGeometry(card(0, 0), card(500, 10));
    expect(geometry.anchorA.x).toBeGreaterThan(OVERMAP_CELL_WIDTH - 1);
    expect(geometry.anchorB.x).toBeLessThan(501);
  });

  it('anchors on top/bottom edges when vertical separation dominates', () => {
    const geometry = computeConnectorGeometry(card(0, 0), card(10, 500));
    expect(geometry.anchorA.y).toBeGreaterThan(OVERMAP_CELL_HEIGHT - 1);
  });

  it('an exact diagonal step (equal column and row offset) produces a straight line, not a curve', () => {
    // A 2-cell diagonal step — an exact multiple of the grid's own pitch
    // in both axes, exactly what two maps placed on a real diagonal in
    // world coordinates produce, regardless of whether cells are square.
    const geometry = computeConnectorGeometry(
      card(0, 0),
      card(2 * OVERMAP_CELL_WIDTH, 2 * OVERMAP_CELL_HEIGHT),
    );
    // Collinear: the anchorA -> controlA vector is parallel to the
    // anchorA -> anchorB vector (zero cross product), not bowed off to
    // one side of it.
    const lineX = geometry.anchorB.x - geometry.anchorA.x;
    const lineY = geometry.anchorB.y - geometry.anchorA.y;
    const controlX = geometry.controlA.x - geometry.anchorA.x;
    const controlY = geometry.controlA.y - geometry.anchorA.y;
    expect(lineX * controlY - lineY * controlX).toBeCloseTo(0);
  });

  it('clamps the handle length between 20 and 120 pixels', () => {
    const close = computeConnectorGeometry(card(0, 0), card(OVERMAP_CELL_WIDTH + 1, 0));
    const closeHandle = Math.hypot(
      close.controlA.x - close.anchorA.x,
      close.controlA.y - close.anchorA.y,
    );
    expect(closeHandle).toBeGreaterThanOrEqual(20);

    const far = computeConnectorGeometry(card(0, 0), card(10000, 0));
    const farHandle = Math.hypot(far.controlA.x - far.anchorA.x, far.controlA.y - far.anchorA.y);
    expect(farHandle).toBeLessThanOrEqual(120);
  });

  it('an exactly axis-aligned pair produces a straight line', () => {
    const geometry = computeConnectorGeometry(card(0, 0), card(500, 0));
    expect(geometry.anchorA.y).toBe(geometry.controlA.y);
    expect(geometry.controlA.y).toBe(geometry.controlB.y);
    expect(geometry.controlB.y).toBe(geometry.anchorB.y);
  });

  it('pointAt(0) and pointAt(1) return the two anchors exactly', () => {
    const geometry = computeConnectorGeometry(card(0, 0), card(500, 10));
    const start = geometry.pointAt(0);
    const end = geometry.pointAt(1);
    expect(start.x).toBeCloseTo(geometry.anchorA.x);
    expect(start.y).toBeCloseTo(geometry.anchorA.y);
    expect(end.x).toBeCloseTo(geometry.anchorB.x);
    expect(end.y).toBeCloseTo(geometry.anchorB.y);
  });

  it('pointAt(0.85)/pointAt(0.15) are the fixed, symmetric badge positions for aToB/bToA counts', () => {
    const geometry = computeConnectorGeometry(card(0, 0), card(500, 10));
    const nearB = geometry.pointAt(0.85);
    const nearA = geometry.pointAt(0.15);
    const distToB = (p) => Math.hypot(p.x - geometry.anchorB.x, p.y - geometry.anchorB.y);
    const distToA = (p) => Math.hypot(p.x - geometry.anchorA.x, p.y - geometry.anchorA.y);
    expect(distToB(nearB)).toBeLessThan(distToA(nearB));
    expect(distToA(nearA)).toBeLessThan(distToB(nearA));
  });
});
