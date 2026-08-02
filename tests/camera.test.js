import { describe, it, expect } from 'vitest';
import { Camera } from '../src/camera.js';

function makeCamera(overrides = {}) {
  return new Camera({ cellW: 10.0, cellH: 20.0, ...overrides });
}

describe('transform', () => {
  it('identity at default', () => {
    const cam = makeCamera();
    expect(cam.worldToScreen(0, 0)).toEqual([0, 0]);
    expect(cam.worldToScreen(3, 2)).toEqual([30, 40]);
  });

  it('offset and zoom apply', () => {
    const cam = makeCamera({ offsetX: 5, offsetY: -10, zoom: 2.0 });
    expect(cam.worldToScreen(1, 1)).toEqual([25, 30]);
  });

  it('screenToCell floors', () => {
    const cam = makeCamera({ zoom: 2.0 });
    expect(cam.screenToCell(39, 79)).toEqual([1, 1]);
    expect(cam.screenToCell(40, 80)).toEqual([2, 2]);
  });

  it('screenToCell is the inverse of worldToScreen', () => {
    const cam = makeCamera({ offsetX: -33, offsetY: 17, zoom: 1.4 });
    const [sx, sy] = cam.worldToScreen(7, 5);
    expect(cam.screenToCell(sx + 1, sy + 1)).toEqual([7, 5]);
  });
});

describe('zoom', () => {
  it('keeps the anchor point fixed', () => {
    const cam = makeCamera({ offsetX: 12, offsetY: -4, zoom: 1.0 });
    const anchor = [57.0, 123.0];
    const wx = (anchor[0] - cam.offsetX) / (cam.cellW * cam.zoom);
    const wy = (anchor[1] - cam.offsetY) / (cam.cellH * cam.zoom);
    cam.zoomAt(anchor[0], anchor[1], 1.5);
    const [sx, sy] = cam.worldToScreen(wx, wy);
    expect(sx).toBeCloseTo(anchor[0], 6);
    expect(sy).toBeCloseTo(anchor[1], 6);
  });

  it('clamps to the zoom limits', () => {
    const cam = makeCamera();
    for (let i = 0; i < 100; i++) cam.zoomAt(0, 0, 2.0);
    expect(cam.zoom).toBe(Camera.ZOOM_MAX);
    for (let i = 0; i < 100; i++) cam.zoomAt(0, 0, 0.5);
    expect(cam.zoom).toBe(Camera.ZOOM_MIN);
  });

  it('reports whether it changed', () => {
    const cam = makeCamera({ zoom: Camera.ZOOM_MAX });
    expect(cam.zoomAt(0, 0, 2.0)).toBe(false);
    expect(cam.zoomAt(0, 0, 0.5)).toBe(true);
  });
});

describe('pan and fit', () => {
  it('pan moves the offsets', () => {
    const cam = makeCamera();
    cam.pan(15, -7);
    expect([cam.offsetX, cam.offsetY]).toEqual([15, -7]);
  });

  it('fit centers the grid in the viewport', () => {
    const cam = makeCamera();
    cam.fit(10, 5, 520, 420, 10);
    const gridW = 10 * cam.cellW * cam.zoom;
    const gridH = 5 * cam.cellH * cam.zoom;
    expect(gridW).toBeLessThanOrEqual(500);
    expect(gridH).toBeLessThanOrEqual(400);
    expect(cam.offsetX).toBeCloseTo((520 - gridW) / 2);
    expect(cam.offsetY).toBeCloseTo((420 - gridH) / 2);
  });

  it('fit zoom respects the limits', () => {
    const cam = makeCamera();
    cam.fit(10000, 10000, 300, 300);
    expect(cam.zoom).toBeGreaterThanOrEqual(Camera.ZOOM_MIN);
    cam.fit(1, 1, 5000, 5000);
    expect(cam.zoom).toBeLessThanOrEqual(Camera.ZOOM_MAX);
  });
});

describe('visibleCells', () => {
  it('the full grid is visible', () => {
    const cam = makeCamera();
    expect(cam.visibleCells(5, 3, 500, 500)).toEqual([0, 0, 5, 3]);
  });

  it('a panned view clips the start', () => {
    const cam = makeCamera({ offsetX: -25, offsetY: -45 });
    const [x0, y0, x1] = cam.visibleCells(100, 100, 100, 100);
    expect([x0, y0]).toEqual([2, 2]);
    expect(x1).toBeGreaterThanOrEqual(12);
    expect(x1).toBeLessThanOrEqual(14);
  });

  it('a view beyond the grid clamps to its extents', () => {
    const cam = makeCamera({ offsetX: 100, offsetY: 100 });
    expect(cam.visibleCells(2, 2, 5000, 5000)).toEqual([0, 0, 2, 2]);
  });
});
