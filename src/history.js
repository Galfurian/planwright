/**
 * Undo/redo history over opaque snapshots (the editor uses project dicts).
 * Ports src/planwright/editor/history.py's UndoHistory exactly.
 */

export class UndoHistory {
  constructor(limit = 200) {
    this.limit = limit;
    this._undo = [];
    this._redo = [];
  }

  /** Record the state before a change; invalidates the redo chain. */
  push(snapshot) {
    this._undo.push(snapshot);
    if (this._undo.length > this.limit) this._undo.shift();
    this._redo.length = 0;
  }

  /** Discard the last snapshot if the change turned out to be a no-op. */
  dropNoop(current) {
    if (this._undo.length > 0 && deepEqual(this._undo[this._undo.length - 1], current)) {
      this._undo.pop();
    }
  }

  /** Pop the last snapshot without involving redo (aborts, reverts). */
  takeLast() {
    return this._undo.length > 0 ? this._undo.pop() : null;
  }

  /** Return the snapshot to restore, or null. `current` becomes redoable. */
  undo(current) {
    if (this._undo.length === 0) return null;
    this._redo.push(current);
    return this._undo.pop();
  }

  redo(current) {
    if (this._redo.length === 0) return null;
    this._undo.push(current);
    return this._redo.pop();
  }
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => deepEqual(value, b[index]));
  }
  if (typeof a === 'object') {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}
