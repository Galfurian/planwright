/**
 * Document/session identity: the current file's name stem, kept separate
 * from the persisted Project model (mirrors the Python app's
 * `Editor.project_path`, which is editor state, never part of
 * `Project.to_dict()`). Export naming and Markdown titles derive from this.
 */

export const DEFAULT_STEM = 'floorplan';

export class DocumentState {
  constructor(stem = DEFAULT_STEM) {
    this.stem = stem;
  }

  /** Derive the stem from an opened/saved-as filename, matching Python's
   * `Path(filename).stem` exactly: directories are stripped first (so a
   * full path behaves the same as a bare basename — browser File objects
   * only ever hand us a basename in practice, but this holds either way),
   * then only a *last* dot that isn't the very first character counts as
   * an extension separator — so ".bashrc" stays ".bashrc" (no extension),
   * matching `Path(".bashrc").stem`, while "estate.json" becomes
   * "estate". Verified directly against Python for both cases plus
   * "..json" -> "." and "a.b.c" -> "a.b". */
  static fromFilename(filename) {
    const basename = filename.replace(/^.*[/\\]/, '');
    const lastDot = basename.lastIndexOf('.');
    const stem = lastDot > 0 ? basename.slice(0, lastDot) : basename;
    return new DocumentState(stem || DEFAULT_STEM);
  }

  /** Export path for `plan` (the active map by default — pass one
   * explicitly to export a *different* map without switching to it
   * first, e.g. document-controller.js's exportMarkdownAll). Single-map
   * projects keep `<stem>`. */
  exportName(project, suffix, plan = project.activeMap) {
    if (project.maps.length === 1) return `${this.stem}${suffix}`;
    return `${this.stem}.${plan.name}${suffix}`;
  }

  markdownTitle(project, plan = project.activeMap) {
    return `${this.stem} — ${plan.name}`;
  }
}
