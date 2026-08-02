/**
 * Local-storage persistence for the editor's in-progress state. This module
 * is the only place in the app that touches `window.localStorage`. It wraps
 * the saved project with its current stem and dirty state, so a reload can
 * restore not just the map, but the exact UI state regarding its backing file.
 */

const KEY = 'planwright:draft:v1';

export function saveDraft({ text, stem, dirty, savedAt = Date.now() }) {
  try {
    const envelope = { version: 1, text, stem, dirty, savedAt };
    localStorage.setItem(KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const envelope = JSON.parse(raw);
    if (
      envelope.version === 1 &&
      typeof envelope.text === 'string' &&
      typeof envelope.stem === 'string' &&
      typeof envelope.dirty === 'boolean' &&
      (envelope.savedAt === undefined || Number.isFinite(envelope.savedAt))
    ) {
      return {
        text: envelope.text,
        stem: envelope.stem,
        dirty: envelope.dirty,
        savedAt: envelope.savedAt,
      };
    }
    // Unrecognized shape/version, discard.
    clearDraft();
    return null;
  } catch {
    // Also discards unparseable JSON or anything that threw on read.
    clearDraft();
    return null;
  }
}

export function clearDraft() {
  try {
    localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
