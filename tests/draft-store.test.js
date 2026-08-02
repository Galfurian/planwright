// @vitest-environment jsdom

import { describe, it, expect, beforeEach } from 'vitest';
import { saveDraft, loadDraft, clearDraft } from '../src/draft-store.js';

const KEY = 'planwright:draft:v1';

describe('draft-store.js', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('round-trips a saved draft', () => {
    expect(saveDraft({ text: '{"a":1}', stem: 'estate', dirty: false, savedAt: 123 })).toBe(true);
    expect(loadDraft()).toEqual({ text: '{"a":1}', stem: 'estate', dirty: false, savedAt: 123 });
  });

  it('returns null when nothing is stored', () => {
    expect(loadDraft()).toBeNull();
  });

  it('clearDraft removes the entry', () => {
    saveDraft({ text: '{}', stem: 'x', dirty: true });
    expect(clearDraft()).toBe(true);
    expect(loadDraft()).toBeNull();
  });

  it('clears and returns null for unparseable JSON', () => {
    localStorage.setItem(KEY, 'not json{{{');
    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    ['missing version', { text: 'x', stem: 'y', dirty: false }],
    ['wrong version', { version: 2, text: 'x', stem: 'y', dirty: false }],
    ['non-string text', { version: 1, text: 5, stem: 'y', dirty: false }],
    ['non-string stem', { version: 1, text: 'x', stem: 5, dirty: false }],
    ['non-boolean dirty', { version: 1, text: 'x', stem: 'y', dirty: 'yes' }],
    [
      'non-numeric savedAt',
      { version: 1, text: 'x', stem: 'y', dirty: false, savedAt: 'yesterday' },
    ],
  ])('clears and returns null for an invalid envelope: %s', (_label, badEnvelope) => {
    localStorage.setItem(KEY, JSON.stringify(badEnvelope));
    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('saveDraft returns false (not a throw) on a storage write failure', () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('quota exceeded');
    };
    expect(saveDraft({ text: 'x', stem: 'y', dirty: false })).toBe(false);
    Storage.prototype.setItem = original;
  });

  it('loadDraft returns null (not a throw) on a storage read failure', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('denied');
    };
    expect(loadDraft()).toBeNull();
    Storage.prototype.getItem = original;
  });

  it('clearDraft returns false (not a throw) on a storage failure', () => {
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = () => {
      throw new Error('denied');
    };
    expect(clearDraft()).toBe(false);
    Storage.prototype.removeItem = original;
  });
});
