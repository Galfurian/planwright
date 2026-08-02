import { Project } from './model.js';
import { deserializeProject, serializeProject } from './project-codec.js';
import { DocumentState } from './document-state.js';
import { asciiExport } from './ascii-export.js';
import { markdownExport } from './markdown-export.js';

/** A canonical fingerprint of a project's content, excluding `active` —
 * which map is active is navigation state (Editor.switchMap() is
 * deliberately not undo-tracked for the same reason), not an edit, and
 * must never by itself make the document dirty. */
function projectContentFingerprint(project) {
  const data = project.toDict();
  delete data.active;
  return JSON.stringify(data);
}

/**
 * Document-session orchestration: New/Open/Save/Save As/Export, dirty
 * tracking, and the busy guard. No DOM, no browser globals — fileIO and
 * confirmDiscard are injected, so this is fully unit-testable in plain
 * Vitest with fakes. See
 * docs/superpowers/specs/2026-08-02-web-file-io-design.md for the full
 * rationale.
 */
export class DocumentController {
  constructor({
    editor,
    fileIO,
    confirmDiscard,
    onStateChange = () => {},
    onProjectReplaced = () => {},
    initialDocument = null,
  }) {
    this.editor = editor;
    this.fileIO = fileIO;
    this.confirmDiscard = confirmDiscard;
    this._onStateChange = onStateChange;
    this._onProjectReplaced = onProjectReplaced;

    // A FileSystemFileHandle can never survive a reload (it's not
    // localStorage-able), so boot restoration never has one to hand in —
    // fileHandle always starts null here, initialDocument or not.
    this.fileHandle = null;
    this.documentState = initialDocument ? initialDocument.documentState : new DocumentState();
    this.cleanSnapshot = initialDocument
      ? initialDocument.cleanSnapshot
      : serializeProject(editor.project);
    this.cleanContentFingerprint =
      this.cleanSnapshot === null ? null : projectContentFingerprint(editor.project);
    this._dirty = initialDocument ? initialDocument.dirty : false;
    this._busy = false;
    this._status = '';
  }

  get project() {
    return this.editor.project;
  }

  get dirty() {
    return this._dirty;
  }

  get busy() {
    return this._busy;
  }

  get status() {
    return this._status;
  }

  _setDirty(next) {
    if (this._dirty === next) return;
    this._dirty = next;
    this._onStateChange();
  }

  _setStatus(next) {
    this._status = next;
    this._onStateChange();
  }

  clearStatus() {
    if (this._status === '') return;
    this._status = '';
    this._onStateChange();
  }

  /** Sets an informational status not tied to any command's own outcome —
   * used by app.js's boot sequence (Task 7) to surface "Local draft could
   * not be restored" when restoreInitialDocument() (Task 5) reports a
   * restoreError, before any command has run at all. */
  setStatus(message) {
    this._setStatus(message);
  }

  /** cleanSnapshot === null is the "no known clean baseline this session"
   * sentinel (used when a dirty draft was restored at boot) — always
   * dirty until an explicit Save/Save As establishes a real baseline. */
  refreshDirty() {
    const fingerprint = projectContentFingerprint(this.editor.project);
    this._setDirty(
      this.cleanContentFingerprint === null || fingerprint !== this.cleanContentFingerprint,
    );
  }

  captureDraft() {
    return {
      text: serializeProject(this.editor.project),
      stem: this.documentState.stem,
      dirty: this._dirty,
    };
  }

  /** Runs `fn` under the busy guard: a second command while one is in
   * flight is rejected (resolves false without running `fn` at all); busy
   * is always cleared in the finally, even if `fn` throws something
   * neither it nor its caller anticipated (e.g. a broken confirmDiscard
   * injection) — this is what makes "every command resolves a boolean,
   * never rejects" an actual guarantee, not just true for the paths this
   * file happens to wrap in its own try/catch. */
  async _runCommand(fn) {
    if (this._busy) return false;
    this._busy = true;
    this._onStateChange();
    try {
      return await fn();
    } catch (error) {
      this._setStatus(`Unexpected error: ${error.message}`);
      return false;
    } finally {
      this._busy = false;
      this._onStateChange();
    }
  }

  async newDocument() {
    return this._runCommand(async () => {
      if (
        this._dirty &&
        !(await this.confirmDiscard('Discard your changes and create a new project?'))
      ) {
        return false;
      }
      const nextProject = Project.new();
      this.editor.replaceProject(nextProject);
      this.fileHandle = null;
      this.documentState = new DocumentState();
      this.cleanSnapshot = serializeProject(nextProject);
      this.cleanContentFingerprint = projectContentFingerprint(nextProject);
      this._setDirty(false);
      this._setStatus('New project created');
      this._onProjectReplaced();
      return true;
    });
  }

  async open() {
    return this._runCommand(async () => {
      if (
        this._dirty &&
        !(await this.confirmDiscard(
          'This project has unsaved changes. Discard them and open another project?',
        ))
      ) {
        return false;
      }
      let opened;
      try {
        opened = await this.fileIO.openProject();
      } catch (error) {
        this._setStatus(`Could not open project: ${error.message}`);
        return false;
      }
      if (opened === null) return false;
      let nextProject;
      try {
        nextProject = deserializeProject(opened.text);
      } catch (error) {
        this._setStatus(`Could not open ${opened.name}: ${error.message}`);
        return false;
      }
      this.editor.replaceProject(nextProject);
      this.fileHandle = opened.handle;
      this.documentState = DocumentState.fromFilename(opened.name);
      this.cleanSnapshot = serializeProject(nextProject);
      this.cleanContentFingerprint = projectContentFingerprint(nextProject);
      this._setDirty(false);
      this._setStatus(`Opened ${opened.name}`);
      this._onProjectReplaced();
      return true;
    });
  }

  /** Shared by save()/saveAs() — forceSaveAs is true only from saveAs(),
   * which always passes handle=null to fileIO.saveProject regardless of
   * whether this.fileHandle is already set (a real Save As always prompts
   * for a new location, even over an existing handle). */
  async _saveInternal(forceSaveAs) {
    const textToSave = serializeProject(this.editor.project); // captured BEFORE the await
    const fingerprintToSave = projectContentFingerprint(this.editor.project); // same snapshot moment
    const adoptingDestination = this.fileHandle === null || forceSaveAs;
    const targetHandle = forceSaveAs ? null : this.fileHandle;
    const suggestedName = `${this.documentState.stem}.json`;
    let result;
    try {
      result = await this.fileIO.saveProject(targetHandle, textToSave, suggestedName);
    } catch (error) {
      // Deliberately does NOT fall back to a download on failure — that
      // would silently change the save destination. fileHandle/
      // documentState/cleanSnapshot stay untouched, still dirty.
      this._setStatus(`Could not save: ${error.message}`);
      return false;
    }
    if (result === null) return false; // cancelled: nothing touched
    this.fileHandle = result.handle;
    if (adoptingDestination) {
      // Only a Save with no existing handle, or an explicit Save As,
      // adopts the destination's name — a direct Save through an
      // existing handle keeps its current identity even though
      // saveProject() always echoes back a name.
      this.documentState = DocumentState.fromFilename(result.name);
    }
    this.cleanSnapshot = textToSave; // the captured text, not a re-serialize after
    this.cleanContentFingerprint = fingerprintToSave;
    this.refreshDirty(); // in case the model changed mid-write
    this._setStatus(`Saved ${result.name}`);
    return true;
  }

  async save() {
    return this._runCommand(() => this._saveInternal(false));
  }

  async saveAs() {
    return this._runCommand(() => this._saveInternal(true));
  }

  async exportAscii() {
    return this._runCommand(async () => {
      const { filename, content } = asciiExport(this.editor.project, this.documentState);
      let result;
      try {
        result = await this.fileIO.downloadOrPickSave(filename, content, 'text/plain');
      } catch (error) {
        this._setStatus(`Could not export: ${error.message}`);
        return false;
      }
      if (result === null) return false;
      this._setStatus(`Exported ${result.name}`);
      return true;
    });
  }

  async exportMarkdown() {
    return this._runCommand(async () => {
      const { filename, content } = markdownExport(this.editor.project, this.documentState);
      let result;
      try {
        result = await this.fileIO.downloadOrPickSave(filename, content, 'text/markdown');
      } catch (error) {
        this._setStatus(`Could not export: ${error.message}`);
        return false;
      }
      if (result === null) return false;
      this._setStatus(`Exported ${result.name}`);
      return true;
    });
  }

  /** Exports every map's Markdown into one chosen directory, in one
   * action — the whole reason this exists is so switching to each map
   * and exporting it individually is never necessary. */
  async exportMarkdownAll() {
    return this._runCommand(async () => {
      const project = this.editor.project;
      const entries = project.maps.map((plan) => markdownExport(project, this.documentState, plan));
      let result;
      try {
        result = await this.fileIO.exportManyToDirectory(entries);
      } catch (error) {
        this._setStatus(`Could not export: ${error.message}`);
        return false;
      }
      if (result === null) return false;
      this._setStatus(`Exported ${result.count} map${result.count === 1 ? '' : 's'} to Markdown`);
      return true;
    });
  }
}
