import { Project } from './model.js';
import { deserializeProject, serializeProject } from './project-codec.js';
import { DocumentState } from './document-state.js';

/**
 * Pure boot-restoration decision — no DOM, no localStorage access of its
 * own. `draft` is whatever draft-store.js's loadDraft() already returned
 * (already envelope-validated — a structurally corrupt envelope never
 * reaches this function; loadDraft() already turned that case into null).
 */
export function restoreInitialDocument(draft) {
  if (draft === null) {
    const project = Project.new();
    return {
      project,
      documentState: new DocumentState(),
      cleanSnapshot: serializeProject(project),
      dirty: false,
      restored: false,
      restoreError: null,
    };
  }
  let project;
  try {
    project = deserializeProject(draft.text);
  } catch {
    const blank = Project.new();
    return {
      project: blank,
      documentState: new DocumentState(),
      cleanSnapshot: serializeProject(blank),
      dirty: false,
      restored: false,
      restoreError: 'invalid-project',
    };
  }
  return {
    project,
    documentState: new DocumentState(draft.stem),
    // The one signal that lets app.js distinguish "there was genuinely
    // nothing to restore" from "there was a draft and it didn't load" —
    // see restoreError above for the other half of that distinction.
    cleanSnapshot: draft.dirty ? null : serializeProject(project),
    dirty: draft.dirty,
    restored: true,
    restoreError: null,
  };
}
