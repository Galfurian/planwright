/**
 * ASCII (.txt) export naming + content. Ports the save_ascii/export_path
 * naming convention from src/planwright/ascii_io.py and editor/core.py.
 */

import { renderAscii } from './render.js';

/** Returns { filename, content } for the active map's ASCII export. */
export function asciiExport(project, documentState) {
  return {
    filename: documentState.exportName(project, '.txt'),
    content: renderAscii(project.activeMap),
  };
}
