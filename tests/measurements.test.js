import { describe, expect, it } from 'vitest';
import { FloorPlan } from '../src/model.js';
import {
  measurementBetween,
  measurementSummary,
  rasterLineCells,
  roomMetricRows,
} from '../src/measurements.js';

describe('ruler geometry', () => {
  it('measures straight-line tile distance and offsets', () => {
    expect(measurementBetween([2, 3], [5, 7])).toEqual({
      dx: 3,
      dy: 4,
      tiles: 5,
      meters: null,
    });
    expect(measurementSummary([2, 3], [5, 7])).toBe('Measure: 5 tiles · Offset 3 × 4 tiles');
  });

  it('adds scaled real-world distance without hiding tile distance', () => {
    expect(measurementSummary([0, 0], [2, 2], 1.5)).toBe(
      'Measure: 2.83 tiles (4.24 m) · Offset 2 × 2 tiles',
    );
  });

  it('returns a continuous raster preview in either direction', () => {
    const forward = rasterLineCells([1, 1], [5, 3]);
    expect(forward).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
      [5, 3],
    ]);
    expect(rasterLineCells([5, 3], [1, 1])).toEqual([...forward].reverse());
  });
});

describe('room metrics', () => {
  it('reports total/interior dimensions and areas plus attached doors', () => {
    const plan = new FloorPlan({ cols: 20, rows: 10 });
    const room = plan.addRoom(0, 0, 10, 6);
    plan.toggleDoor(3, 0);
    expect(roomMetricRows(plan, room)).toEqual([
      { label: 'Total size', value: '10 × 6 tiles' },
      { label: 'Interior size', value: '8 × 4 tiles' },
      { label: 'Total area', value: '60 tiles²' },
      { label: 'Interior area', value: '32 tiles²' },
      { label: 'Doors', value: '1' },
    ]);
  });

  it('adds meter and square-meter equivalents when scale is configured', () => {
    const plan = new FloorPlan({ cols: 20, rows: 10 });
    const room = plan.addRoom(0, 0, 5, 4);
    expect(roomMetricRows(plan, room, 1.5)).toEqual([
      { label: 'Total size', value: '5 × 4 tiles (7.5 × 6 m)' },
      { label: 'Interior size', value: '3 × 2 tiles (4.5 × 3 m)' },
      { label: 'Total area', value: '20 tiles² (45 m²)' },
      { label: 'Interior area', value: '6 tiles² (13.5 m²)' },
      { label: 'Doors', value: '0' },
    ]);
  });
});
