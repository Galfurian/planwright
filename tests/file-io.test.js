// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  openProject,
  saveProject,
  downloadOrPickSave,
  exportManyToDirectory,
} from '../src/file-io.js';

function fakeFileHandle({ name, content = '' }) {
  const handle = {
    name,
    writes: [],
    async getFile() {
      return {
        name,
        async text() {
          return content;
        },
      };
    },
    async createWritable() {
      return {
        async write(text) {
          handle.writes.push(text);
        },
        async close() {},
      };
    },
  };
  return handle;
}

function abortError() {
  return new DOMException('The user aborted a request.', 'AbortError');
}

function fakeDirectoryHandle() {
  const files = new Map();
  return {
    files,
    async getFileHandle(name, { create } = {}) {
      if (!create && !files.has(name)) throw new Error(`No such file: ${name}`);
      if (!files.has(name)) files.set(name, fakeFileHandle({ name }));
      return files.get(name);
    },
  };
}

if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
}
if (typeof File.prototype.text === 'undefined') {
  File.prototype.text = function () {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.readAsText(this);
    });
  };
}

describe('file-io.js', () => {
  afterEach(() => {
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
    delete window.showDirectoryPicker;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('openProject — native path', () => {
    it('canOpen/canSave are detected independently: native Open works with no showSaveFilePicker defined', async () => {
      const handle = fakeFileHandle({ name: 'estate.json', content: '{"a":1}' });
      window.showOpenFilePicker = vi.fn(async () => [handle]);
      const result = await openProject();
      expect(result).toEqual({ text: '{"a":1}', name: 'estate.json', handle });
    });

    it('returns null when the picker is cancelled (AbortError)', async () => {
      window.showOpenFilePicker = vi.fn(async () => {
        throw abortError();
      });
      expect(await openProject()).toBeNull();
    });

    it('propagates a non-AbortError picker failure', async () => {
      window.showOpenFilePicker = vi.fn(async () => {
        throw new Error('disk exploded');
      });
      await expect(openProject()).rejects.toThrow('disk exploded');
    });
  });

  describe('openProject — fallback path', () => {
    it('resolves with text/name/null-handle on change, and removes the temporary input', async () => {
      const promise = openProject();
      const input = document.querySelector('input[type="file"]');
      expect(input).not.toBeNull();
      const file = new File(['{"a":1}'], 'estate.json', { type: 'application/json' });
      Object.defineProperty(input, 'files', { value: [file] });
      input.dispatchEvent(new Event('change'));
      expect(await promise).toEqual({ text: '{"a":1}', name: 'estate.json', handle: null });
      expect(document.querySelector('input[type="file"]')).toBeNull();
    });

    it('resolves null on cancel, and removes the temporary input', async () => {
      const promise = openProject();
      const input = document.querySelector('input[type="file"]');
      input.dispatchEvent(new Event('cancel'));
      expect(await promise).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
    });

    it('removes the temporary input even if reading the file throws', async () => {
      const promise = openProject();
      const input = document.querySelector('input[type="file"]');
      const badFile = { name: 'bad.json', text: () => Promise.reject(new Error('read failed')) };
      Object.defineProperty(input, 'files', { value: [badFile] });
      input.dispatchEvent(new Event('change'));
      await expect(promise).rejects.toThrow('read failed');
      expect(document.querySelector('input[type="file"]')).toBeNull();
    });
  });

  describe('saveProject', () => {
    it('writes straight to an existing handle, never opening a picker', async () => {
      const handle = fakeFileHandle({ name: 'estate.json' });
      window.showSaveFilePicker = vi.fn();
      const result = await saveProject(handle, '{"b":2}', 'estate.json');
      expect(result).toEqual({ kind: 'written', handle, name: 'estate.json' });
      expect(handle.writes).toEqual(['{"b":2}']);
      expect(window.showSaveFilePicker).not.toHaveBeenCalled();
    });

    it('opens the native save picker when no handle is given, and returns the new handle', async () => {
      const newHandle = fakeFileHandle({ name: 'chosen.json' });
      window.showSaveFilePicker = vi.fn(async () => newHandle);
      const result = await saveProject(null, '{"c":3}', 'estate.json');
      expect(result).toEqual({ kind: 'written', handle: newHandle, name: 'chosen.json' });
      expect(newHandle.writes).toEqual(['{"c":3}']);
    });

    it('returns null when the native save picker is cancelled', async () => {
      window.showSaveFilePicker = vi.fn(async () => {
        throw abortError();
      });
      expect(await saveProject(null, '{}', 'estate.json')).toBeNull();
    });

    it('falls back to a download when no handle and no native picker', async () => {
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const result = await saveProject(null, '{"d":4}', 'estate.json');
      expect(result).toEqual({ kind: 'downloaded', handle: null, name: 'estate.json' });
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('downloadOrPickSave', () => {
    it('never has a handle field, native path', async () => {
      const handle = fakeFileHandle({ name: 'estate.txt' });
      window.showSaveFilePicker = vi.fn(async () => handle);
      const result = await downloadOrPickSave('estate.txt', 'ascii art', 'text/plain');
      expect(result).toEqual({ kind: 'written', name: 'estate.txt' });
      expect('handle' in result).toBe(false);
    });

    it('never has a handle field, fallback download path', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const result = await downloadOrPickSave('estate.txt', 'ascii art', 'text/plain');
      expect(result).toEqual({ kind: 'downloaded', name: 'estate.txt' });
      expect('handle' in result).toBe(false);
    });

    it('returns null on cancellation', async () => {
      window.showSaveFilePicker = vi.fn(async () => {
        throw abortError();
      });
      expect(await downloadOrPickSave('estate.txt', 'x', 'text/plain')).toBeNull();
    });
  });

  describe('exportManyToDirectory', () => {
    it('native path: writes every entry into the chosen directory, no per-file prompt', async () => {
      const dirHandle = fakeDirectoryHandle();
      window.showDirectoryPicker = vi.fn(async () => dirHandle);
      const entries = [
        { filename: 'estate.floor0.md', content: 'floor0 content' },
        { filename: 'estate.garden.md', content: 'garden content' },
      ];
      const result = await exportManyToDirectory(entries);
      expect(result).toEqual({ kind: 'written', count: 2 });
      expect(window.showDirectoryPicker).toHaveBeenCalledTimes(1);
      expect(dirHandle.files.get('estate.floor0.md').writes).toEqual(['floor0 content']);
      expect(dirHandle.files.get('estate.garden.md').writes).toEqual(['garden content']);
    });

    it('returns null when the directory picker is cancelled, writing nothing', async () => {
      window.showDirectoryPicker = vi.fn(async () => {
        throw abortError();
      });
      expect(await exportManyToDirectory([{ filename: 'a.md', content: 'x' }])).toBeNull();
    });

    it('propagates a non-AbortError picker failure', async () => {
      window.showDirectoryPicker = vi.fn(async () => {
        throw new Error('disk exploded');
      });
      await expect(exportManyToDirectory([{ filename: 'a.md', content: 'x' }])).rejects.toThrow(
        'disk exploded',
      );
    });

    it('fallback path: downloads every entry individually when there is no directory picker', async () => {
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const entries = [
        { filename: 'a.md', content: 'x' },
        { filename: 'b.md', content: 'y' },
      ];
      const result = await exportManyToDirectory(entries);
      expect(result).toEqual({ kind: 'downloaded', count: 2 });
      expect(clickSpy).toHaveBeenCalledTimes(2);
    });

    it('an empty entry list resolves without opening a picker at all', async () => {
      window.showDirectoryPicker = vi.fn(async () => fakeDirectoryHandle());
      const result = await exportManyToDirectory([]);
      expect(result).toEqual({ kind: 'written', count: 0 });
      expect(window.showDirectoryPicker).toHaveBeenCalledTimes(1);
    });
  });
});
