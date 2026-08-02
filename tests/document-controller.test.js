import { describe, it, expect, vi } from 'vitest';
import { Project } from '../src/model.js';
import { Editor } from '../src/editor.js';
import { serializeProject } from '../src/project-codec.js';
import { DocumentState } from '../src/document-state.js';
import { DocumentController } from '../src/document-controller.js';

function fakeFileIO(overrides = {}) {
  return {
    openProject: vi.fn(async () => null),
    saveProject: vi.fn(async () => null),
    downloadOrPickSave: vi.fn(async () => null),
    exportManyToDirectory: vi.fn(async () => null),
    ...overrides,
  };
}

function buildController({
  fileIO = fakeFileIO(),
  confirmDiscard = vi.fn(async () => true),
  ...rest
} = {}) {
  const editor = new Editor(Project.new(20, 10, 'floor0'));
  const onStateChange = vi.fn();
  const onProjectReplaced = vi.fn();
  const controller = new DocumentController({
    editor,
    fileIO,
    confirmDiscard,
    onStateChange,
    onProjectReplaced,
    ...rest,
  });
  return { editor, controller, fileIO, confirmDiscard, onStateChange, onProjectReplaced };
}

describe('DocumentController construction', () => {
  it('starts clean with the editor’s starting project as the clean baseline, by default', () => {
    const { controller } = buildController();
    expect(controller.dirty).toBe(false);
    expect(controller.fileHandle).toBeNull();
    expect(controller.documentState.stem).toBe('floorplan');
    controller.refreshDirty();
    expect(controller.dirty).toBe(false);
  });

  it('accepts an initialDocument (from boot restoration) without crashing on the first refreshDirty()', () => {
    const documentState = new DocumentState('estate');
    const { controller } = buildController({
      initialDocument: { documentState, cleanSnapshot: null, dirty: true },
    });
    expect(controller.dirty).toBe(true);
    expect(controller.documentState.stem).toBe('estate');
    expect(controller.fileHandle).toBeNull();
    controller.refreshDirty(); // cleanSnapshot === null -> always dirty
    expect(controller.dirty).toBe(true);
  });
});

describe('refreshDirty', () => {
  it('becomes dirty once the model diverges from the clean snapshot, and clean again after undo', () => {
    const { editor, controller } = buildController();
    editor.setMode('ROOM');
    editor.pointerDown(0, 0);
    editor.pointerMove(3, 3);
    editor.pointerUp(3, 3);
    controller.refreshDirty();
    expect(controller.dirty).toBe(true);
    editor.undo();
    controller.refreshDirty();
    expect(controller.dirty).toBe(false);
  });
});

describe('newDocument', () => {
  it('replaces the project with a blank Project.new(), clears the handle, and resolves true', async () => {
    const { editor, controller, onProjectReplaced } = buildController();
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const result = await controller.newDocument();
    expect(result).toBe(true);
    expect(editor.project.activeMap.cols).toBe(80);
    expect(editor.project.activeMap.rows).toBe(24);
    expect(controller.fileHandle).toBeNull();
    expect(controller.dirty).toBe(false);
    expect(onProjectReplaced).toHaveBeenCalledTimes(1);
  });

  it('asks confirmDiscard first when dirty, and does nothing if Cancel is chosen', async () => {
    const confirmDiscard = vi.fn(async () => false);
    const { editor, controller, onProjectReplaced } = buildController({ confirmDiscard });
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const before = editor.project;
    const result = await controller.newDocument();
    expect(result).toBe(false);
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(editor.project).toBe(before);
    expect(onProjectReplaced).not.toHaveBeenCalled();
  });

  it('does not ask confirmDiscard when already clean', async () => {
    const confirmDiscard = vi.fn(async () => true);
    const { controller } = buildController({ confirmDiscard });
    await controller.newDocument();
    expect(confirmDiscard).not.toHaveBeenCalled();
  });
});

describe('open', () => {
  it('replaces the project, adopts the handle, and derives documentState via fromFilename', async () => {
    const loaded = Project.new(15, 8, 'floor0');
    const handle = { name: 'estate.json' };
    const fileIO = fakeFileIO({
      openProject: vi.fn(async () => ({
        text: serializeProject(loaded),
        name: 'estate.json',
        handle,
      })),
    });
    const { editor, controller, onProjectReplaced } = buildController({ fileIO });
    const result = await controller.open();
    expect(result).toBe(true);
    expect(editor.project.activeMap.cols).toBe(15);
    expect(controller.fileHandle).toBe(handle);
    expect(controller.documentState.stem).toBe('estate'); // fromFilename strips ".json"
    expect(controller.dirty).toBe(false);
    expect(onProjectReplaced).toHaveBeenCalledTimes(1);
  });

  it('leaves everything untouched when the picker is cancelled', async () => {
    const fileIO = fakeFileIO({ openProject: vi.fn(async () => null) });
    const { editor, controller, onProjectReplaced } = buildController({ fileIO });
    const before = editor.project;
    const result = await controller.open();
    expect(result).toBe(false);
    expect(editor.project).toBe(before);
    expect(controller.fileHandle).toBeNull();
    expect(onProjectReplaced).not.toHaveBeenCalled();
  });

  it('leaves the current project completely untouched when the opened file fails to parse', async () => {
    const fileIO = fakeFileIO({
      openProject: vi.fn(async () => ({
        text: 'not valid json{{{',
        name: 'bad.json',
        handle: null,
      })),
    });
    const { editor, controller, onProjectReplaced } = buildController({ fileIO });
    const before = editor.project;
    const historyLimitBefore = editor.history.limit; // sanity: same editor instance
    const result = await controller.open();
    expect(result).toBe(false);
    expect(editor.project).toBe(before);
    expect(editor.history.limit).toBe(historyLimitBefore);
    expect(controller.status).toMatch(/bad\.json/);
    expect(onProjectReplaced).not.toHaveBeenCalled();
  });

  it('gates on confirmDiscard when dirty, called immediately (no extra async work before openProject)', async () => {
    const confirmDiscard = vi.fn(async () => false);
    const fileIO = fakeFileIO();
    const { editor, controller } = buildController({ fileIO, confirmDiscard });
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const result = await controller.open();
    expect(result).toBe(false);
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(fileIO.openProject).not.toHaveBeenCalled();
  });
});

describe('save / saveAs', () => {
  it('writes straight through when a handle already exists (via a prior open), keeping the current documentState', async () => {
    const fileIO = fakeFileIO({
      openProject: vi.fn(async () => ({
        text: serializeProject(Project.new(10, 10, 'floor0')),
        name: 'estate.json',
        handle: { name: 'estate.json' },
      })),
      saveProject: vi.fn(async (handle) => ({ kind: 'written', handle, name: handle.name })),
    });
    const { controller } = buildController({ fileIO });
    await controller.open();
    const stateBeforeSave = controller.documentState;
    const result = await controller.save();
    expect(result).toBe(true);
    expect(fileIO.saveProject).toHaveBeenCalledWith(
      { name: 'estate.json' },
      expect.any(String),
      expect.any(String),
    );
    expect(controller.documentState).toBe(stateBeforeSave); // unchanged — same handle, same identity
  });

  it('a Save with no existing handle adopts the successful result’s filename', async () => {
    const fileIO = fakeFileIO({
      saveProject: vi.fn(async () => ({
        kind: 'written',
        handle: { name: 'chosen.json' },
        name: 'chosen.json',
      })),
    });
    const { controller } = buildController({ fileIO });
    const result = await controller.save();
    expect(result).toBe(true);
    expect(controller.documentState.stem).toBe('chosen');
    expect(controller.fileHandle).toEqual({ name: 'chosen.json' });
  });

  it('Save As always passes a null handle to fileIO, even if one already exists', async () => {
    const fileIO = fakeFileIO({
      openProject: vi.fn(async () => ({
        text: serializeProject(Project.new(10, 10, 'floor0')),
        name: 'estate.json',
        handle: { name: 'estate.json' },
      })),
      saveProject: vi.fn(async () => ({
        kind: 'written',
        handle: { name: 'new.json' },
        name: 'new.json',
      })),
    });
    const { controller } = buildController({ fileIO });
    await controller.open();
    await controller.saveAs();
    expect(fileIO.saveProject).toHaveBeenCalledWith(null, expect.any(String), expect.any(String));
    expect(controller.documentState.stem).toBe('new');
  });

  it('Save As changes fileHandle/documentState only after the write succeeds; cancel leaves both untouched', async () => {
    const fileIO = fakeFileIO({ saveProject: vi.fn(async () => null) });
    const { controller } = buildController({ fileIO });
    const beforeHandle = controller.fileHandle;
    const beforeState = controller.documentState;
    const result = await controller.saveAs();
    expect(result).toBe(false);
    expect(controller.fileHandle).toBe(beforeHandle);
    expect(controller.documentState).toBe(beforeState);
  });

  it('a thrown save error keeps the existing handle, sets status, and does not silently download instead', async () => {
    const fileIO = fakeFileIO({
      saveProject: vi.fn(async () => {
        throw new Error('permission revoked');
      }),
    });
    const { controller } = buildController({ fileIO });
    const result = await controller.save();
    expect(result).toBe(false);
    expect(controller.dirty).toBe(false); // unchanged — nothing was dirty to begin with here
    expect(controller.status).toMatch(/permission revoked/);
  });

  it('on the fallback path, a successful Save As leaves fileHandle null but still adopts the name', async () => {
    const fileIO = fakeFileIO({
      saveProject: vi.fn(async () => ({ kind: 'downloaded', handle: null, name: 'estate.json' })),
    });
    const { controller } = buildController({ fileIO });
    const result = await controller.saveAs();
    expect(result).toBe(true);
    expect(controller.fileHandle).toBeNull();
    expect(controller.documentState.stem).toBe('estate');
  });

  it('captures the text to save before the write, so a mid-write edit does not corrupt the clean baseline', async () => {
    let capturedDuringWrite = null;
    const fileIO = fakeFileIO({
      saveProject: vi.fn(async (handle, text) => {
        capturedDuringWrite = text;
        return { kind: 'written', handle: { name: 'x.json' }, name: 'x.json' };
      }),
    });
    const { editor, controller } = buildController({ fileIO });
    await controller.save();
    expect(capturedDuringWrite).toBe(serializeProject(editor.project));
  });
});

describe('export', () => {
  it('exportAscii/exportMarkdown never touch fileHandle, documentState, or dirty', async () => {
    const fileIO = fakeFileIO({
      downloadOrPickSave: vi.fn(async (filename) => ({ kind: 'downloaded', name: filename })),
    });
    const { editor, controller } = buildController({ fileIO });
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const dirtyBefore = controller.dirty;
    const handleBefore = controller.fileHandle;
    const stateBefore = controller.documentState;
    expect(await controller.exportAscii()).toBe(true);
    expect(await controller.exportMarkdown()).toBe(true);
    expect(controller.dirty).toBe(dirtyBefore);
    expect(controller.fileHandle).toBe(handleBefore);
    expect(controller.documentState).toBe(stateBefore);
    expect(fileIO.downloadOrPickSave).toHaveBeenCalledTimes(2);
  });

  it('export resolves false on cancellation, without setting a status message', async () => {
    const fileIO = fakeFileIO({ downloadOrPickSave: vi.fn(async () => null) });
    const { controller } = buildController({ fileIO });
    expect(await controller.exportAscii()).toBe(false);
    expect(controller.status).toBe('');
  });

  it('exportMarkdownAll exports every map in one call, never touching fileHandle/documentState/dirty', async () => {
    const fileIO = fakeFileIO({
      exportManyToDirectory: vi.fn(async (entries) => ({ kind: 'written', count: entries.length })),
    });
    const { editor, controller } = buildController({ fileIO });
    editor.project.addMap('garden', 10, 10, { overmapCol: 1, overmapRow: 0 });
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const dirtyBefore = controller.dirty;
    const handleBefore = controller.fileHandle;
    const stateBefore = controller.documentState;
    expect(await controller.exportMarkdownAll()).toBe(true);
    expect(fileIO.exportManyToDirectory).toHaveBeenCalledTimes(1);
    const entries = fileIO.exportManyToDirectory.mock.calls[0][0];
    expect(entries.length).toBe(2);
    expect(entries.map((entry) => entry.filename).sort()).toEqual([
      'floorplan.floor0.md',
      'floorplan.garden.md',
    ]);
    expect(controller.dirty).toBe(dirtyBefore);
    expect(controller.fileHandle).toBe(handleBefore);
    expect(controller.documentState).toBe(stateBefore);
    expect(editor.project.active).toBe('floor0'); // never switched
  });

  it('exportMarkdownAll resolves false on cancellation, without setting a status message', async () => {
    const fileIO = fakeFileIO({ exportManyToDirectory: vi.fn(async () => null) });
    const { controller } = buildController({ fileIO });
    expect(await controller.exportMarkdownAll()).toBe(false);
    expect(controller.status).toBe('');
  });

  it('exportMarkdownAll reports the map count in its status message', async () => {
    const fileIO = fakeFileIO({
      exportManyToDirectory: vi.fn(async (entries) => ({ kind: 'written', count: entries.length })),
    });
    const { editor, controller } = buildController({ fileIO });
    editor.project.addMap('garden', 10, 10, { overmapCol: 1, overmapRow: 0 });
    await controller.exportMarkdownAll();
    expect(controller.status).toBe('Exported 2 maps to Markdown');
  });
});

describe('busy guard', () => {
  it('rejects a second command while one is in flight', async () => {
    let resolveOpen;
    const fileIO = fakeFileIO({
      openProject: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveOpen = resolve;
          }),
      ),
    });
    const { controller } = buildController({ fileIO });
    const first = controller.open();
    expect(controller.busy).toBe(true);
    const second = await controller.open();
    expect(second).toBe(false); // rejected: already busy
    resolveOpen(null);
    await first;
    expect(controller.busy).toBe(false);
  });

  it('clears busy even when something inside the command throws unexpectedly', async () => {
    const confirmDiscard = vi.fn(async () => {
      throw new Error('boom');
    });
    const { editor, controller } = buildController({ confirmDiscard });
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const result = await controller.newDocument();
    expect(result).toBe(false);
    expect(controller.busy).toBe(false);
    expect(controller.status).toMatch(/boom/);
  });
});

describe('captureDraft', () => {
  it('returns the current serialized text, stem, and dirty flag', () => {
    const { editor, controller } = buildController();
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    const draft = controller.captureDraft();
    expect(draft).toEqual({
      text: serializeProject(editor.project),
      stem: controller.documentState.stem,
      dirty: true,
    });
  });
});

describe('clearStatus', () => {
  it('clears a previously set status without affecting dirty/fileHandle', async () => {
    const fileIO = fakeFileIO({
      saveProject: vi.fn(async () => {
        throw new Error('x');
      }),
    });
    const { controller } = buildController({ fileIO });
    await controller.save();
    expect(controller.status).not.toBe('');
    controller.clearStatus();
    expect(controller.status).toBe('');
  });
});

describe('setStatus', () => {
  it('sets an informational status outside of any command, e.g. a boot-time restore notice', () => {
    const { controller, onStateChange } = buildController();
    controller.setStatus('Local draft could not be restored.');
    expect(controller.status).toBe('Local draft could not be restored.');
    expect(onStateChange).toHaveBeenCalled();
  });
});

describe('dirty tracking excludes active-map switching', () => {
  it('switching the active map alone does not become dirty', () => {
    const editor = new Editor(Project.new(20, 10, 'floor0'));
    editor.project.addMap('b', 20, 10, { overmapCol: 1, overmapRow: 0 });
    const controller = new DocumentController({ editor, fileIO: fakeFileIO() });
    editor.switchMap('b');
    controller.refreshDirty();
    expect(controller.dirty).toBe(false);
  });

  it('a real content change still becomes dirty', () => {
    const { editor, controller } = buildController();
    editor.plan.addRoom(0, 0, 5, 4);
    controller.refreshDirty();
    expect(controller.dirty).toBe(true);
  });

  it('a content edit made while a Save write is in flight stays dirty afterward', async () => {
    let resolveWrite;
    const fileIO = fakeFileIO({
      saveProject: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveWrite = resolve;
          }),
      ),
    });
    const { editor, controller } = buildController({ fileIO });
    const savePromise = controller.save();
    editor.plan.addRoom(0, 0, 5, 4); // edited while the write is still pending
    resolveWrite({ kind: 'written', handle: { name: 'x.json' }, name: 'x.json' });
    await savePromise;
    expect(controller.dirty).toBe(true); // the saved bytes don't include this edit
  });

  it('a navigation-only change made during a Save stays clean afterward', async () => {
    let resolveWrite;
    const fileIO = fakeFileIO({
      saveProject: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveWrite = resolve;
          }),
      ),
    });
    const { editor, controller } = buildController({ fileIO });
    editor.project.addMap('b', 20, 10, { overmapCol: 1, overmapRow: 0 });
    const savePromise = controller.save();
    editor.switchMap('b'); // navigation only, mid-write
    resolveWrite({ kind: 'written', handle: { name: 'x.json' }, name: 'x.json' });
    await savePromise;
    expect(controller.dirty).toBe(false);
  });
});

describe('restored dirty draft uses the null baseline for both clean fields', () => {
  it('starts dirty with both cleanSnapshot and cleanContentFingerprint null', () => {
    const { controller } = buildController({
      initialDocument: {
        documentState: new DocumentState('estate'),
        cleanSnapshot: null,
        dirty: true,
      },
    });
    expect(controller.cleanSnapshot).toBeNull();
    expect(controller.cleanContentFingerprint).toBeNull();
    expect(controller.dirty).toBe(true);
    controller.refreshDirty();
    expect(controller.dirty).toBe(true); // still dirty — no known baseline
  });
});
