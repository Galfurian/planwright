import { describe, it, expect } from 'vitest';
import { UndoHistory } from '../src/history.js';

describe('UndoHistory', () => {
  it('undo/redo on empty return null', () => {
    const history = new UndoHistory();
    expect(history.undo({ v: 1 })).toBeNull();
    expect(history.redo({ v: 1 })).toBeNull();
  });

  it('undo returns the snapshot and enables redo', () => {
    const history = new UndoHistory();
    history.push({ v: 1 });
    expect(history.undo({ v: 2 })).toEqual({ v: 1 });
    expect(history.redo({ v: 1 })).toEqual({ v: 2 });
  });

  it('push clears the redo chain', () => {
    const history = new UndoHistory();
    history.push({ v: 1 });
    history.undo({ v: 2 });
    history.push({ v: 3 });
    expect(history.redo({ v: 3 })).toBeNull();
  });

  it('dropNoop pops only a matching snapshot', () => {
    const history = new UndoHistory();
    history.push({ v: 1 });
    history.dropNoop({ v: 2 }); // differs: kept
    expect(history.takeLast()).toEqual({ v: 1 });
    history.push({ v: 1 });
    history.dropNoop({ v: 1 }); // equal: dropped
    expect(history.takeLast()).toBeNull();
  });

  it('takeLast does not touch redo', () => {
    const history = new UndoHistory();
    history.push({ v: 1 });
    history.undo({ v: 2 });
    history.push({ v: 3 });
    history.takeLast();
    expect(history.redo({ v: 0 })).toBeNull();
  });

  it('the limit trims the oldest snapshot', () => {
    const history = new UndoHistory(3);
    for (let value = 0; value < 5; value++) history.push({ v: value });
    const snapshots = [1, 2, 3, 4].map(() => history.takeLast());
    expect(snapshots).toEqual([{ v: 4 }, { v: 3 }, { v: 2 }, null]);
  });
});
