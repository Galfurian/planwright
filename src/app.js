/**
 * Bootstrap/wiring for the browser editor. Boots from a localStorage
 * draft if one exists (see restore-initial-document.js), otherwise a
 * blank project — replacing the hardcoded FIXTURE fixture Plans 1-3 used.
 * Wires editor.js + grid.js to camera.js, and document-controller.js +
 * file-io.js + draft-store.js to the File menu.
 */

import { Camera } from './camera.js';
import {
  Editor,
  fieldSpecFor,
  MODE_SELECT,
  MODE_ROOM,
  MODE_WALL,
  MODE_DOOR,
  MODE_TEXT,
  MODE_LOCATION,
  MODE_MEASURE,
  MODE_TRANSITION,
  MODE_PAINT,
  MODE_MULTISELECT,
} from './editor.js';
import { transitionTargetStatus } from './model.js';
import { PAINT_PALETTES } from './paint-palette.js';
import {
  formatMeasurementNumber,
  locationStatusSummary,
  measurementSummary,
  nearestLocationRows,
  roomMetricRows,
} from './measurements.js';
import { buildGrid, redraw, attachPointerEvents } from './grid.js';
import { wireGridSettingsDialog } from './grid-settings-dialog.js';
import { wireConfirmDialog } from './confirm-dialog.js';
import { wireOvermapView } from './overmap-view.js';
import { OVERMAP_CELL_WIDTH, OVERMAP_CELL_HEIGHT } from './overmap-geometry.js';
import { DocumentController } from './document-controller.js';
import { openProject, saveProject, downloadOrPickSave, exportManyToDirectory } from './file-io.js';
import { loadDraft, saveDraft, clearDraft } from './draft-store.js';
import { restoreInitialDocument } from './restore-initial-document.js';

// -------------------------------------------------------------------- boot

const initial = restoreInitialDocument(loadDraft());
const editor = new Editor(initial.project);
const camera = new Camera({ cellW: editor.project.cellWidth, cellH: editor.project.cellHeight });

const worldGrid = document.getElementById('world-grid');
const canvasWrap = document.getElementById('canvas-wrap');
const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));
const infoPanel = document.getElementById('info-panel');
const fieldElements = {};
let currentSelectionKey = null;
const statusText = document.getElementById('status-text');
const draftBadge = document.getElementById('draft-badge');
const scaleRuler = document.getElementById('scale-ruler');
const scaleRulerBar = scaleRuler.querySelector('.ruler-bar');
const scaleRulerLabel = scaleRuler.querySelector('.ruler-label');
const gridSettingsDialogEl = document.getElementById('grid-settings-dialog');
const confirmDialogEl = document.getElementById('confirm-dialog');
const overmapToggleBtn = document.getElementById('overmap-toggle-btn');
const overmapDialogEl = document.getElementById('overmap-dialog');
const overmapSurfaceEl = document.getElementById('overmap-surface');
const overmapConnectorLayerEl = document.getElementById('overmap-connectors');
const overmapDeleteBtn = document.getElementById('overmap-delete-btn');
const overmapCloseBtn = document.getElementById('overmap-close-btn');
const fileMenuEl = document.getElementById('file-menu');
const fileMenuButtons = Array.from(fileMenuEl.querySelectorAll('.file-menu-items button'));
const bodyEl = document.getElementById('body');
const toolbarEl = document.getElementById('toolbar');
const sidebarEl = document.getElementById('sidebar');
const sidebarResizerEl = document.getElementById('sidebar-resizer');

document.documentElement.style.setProperty('--overmap-cell-w', `${OVERMAP_CELL_WIDTH}px`);
document.documentElement.style.setProperty('--overmap-cell-h', `${OVERMAP_CELL_HEIGHT}px`);

// These are intentionally code-level presentation settings rather than
// user preferences. Both palette controls use the same renderer, so changing
// one separator recipe changes Brush and Location consistently. Lines are
// separate flex items and therefore never run through their label.
const PALETTE_SEPARATOR_CONFIG = Object.freeze({
  palette: Object.freeze({ labelAlign: 'center', linePosition: 'middle', thickness: 2 }),
  group: Object.freeze({ labelAlign: 'left', linePosition: 'middle', thickness: 1 }),
});

const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 720;
const MIN_CANVAS_WIDTH = 180;

function setSidebarWidth(requestedWidth) {
  const layoutReservedWidth =
    toolbarEl.getBoundingClientRect().width +
    sidebarResizerEl.getBoundingClientRect().width +
    MIN_CANVAS_WIDTH;
  const availableMaximum = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, bodyEl.clientWidth - layoutReservedWidth),
  );
  const width = Math.min(availableMaximum, Math.max(SIDEBAR_MIN_WIDTH, requestedWidth));
  sidebarEl.style.width = `${width}px`;
  sidebarResizerEl.setAttribute('aria-valuemin', String(SIDEBAR_MIN_WIDTH));
  sidebarResizerEl.setAttribute('aria-valuemax', String(availableMaximum));
  sidebarResizerEl.setAttribute('aria-valuenow', String(Math.round(width)));
}

let sidebarResizeStart = null;
sidebarResizerEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  sidebarResizeStart = { pointerX: event.clientX, width: sidebarEl.getBoundingClientRect().width };
  sidebarResizerEl.setPointerCapture(event.pointerId);
  document.body.classList.add('resizing-sidebar');
});
sidebarResizerEl.addEventListener('pointermove', (event) => {
  if (sidebarResizeStart === null) return;
  setSidebarWidth(sidebarResizeStart.width + sidebarResizeStart.pointerX - event.clientX);
});
function finishSidebarResize(event) {
  if (sidebarResizeStart === null) return;
  sidebarResizeStart = null;
  if (sidebarResizerEl.hasPointerCapture(event.pointerId)) {
    sidebarResizerEl.releasePointerCapture(event.pointerId);
  }
  document.body.classList.remove('resizing-sidebar');
}
sidebarResizerEl.addEventListener('pointerup', finishSidebarResize);
sidebarResizerEl.addEventListener('pointercancel', finishSidebarResize);
sidebarResizerEl.addEventListener('keydown', (event) => {
  const direction = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
  if (direction === 0) return;
  event.preventDefault();
  setSidebarWidth(sidebarEl.getBoundingClientRect().width + direction * 20);
});
window.addEventListener('resize', () => setSidebarWidth(sidebarEl.getBoundingClientRect().width));

// gridHandle (renamed from `handle`, Plan 3's name) is grid.js's DOM
// handle — an unrelated concept from document-controller.js's fileHandle,
// below; the rename avoids two same-named "handle"s side by side.
let gridHandle = null;

const confirmDialog = wireConfirmDialog({
  dialog: confirmDialogEl,
  titleEl: document.getElementById('cf-title'),
  messageEl: document.getElementById('cf-message'),
  cancelButton: document.getElementById('cf-cancel'),
  confirmButton: document.getElementById('cf-confirm'),
});
const confirmDiscard = (message) =>
  confirmDialog({ title: 'Unsaved changes', message, confirmLabel: 'Discard', danger: true });

// ----------------------------------------------------------- overmap view

const overmapView = wireOvermapView({
  dialog: overmapDialogEl,
  surface: overmapSurfaceEl,
  connectorLayer: overmapConnectorLayerEl,
  deleteButton: overmapDeleteBtn,
  closeButton: overmapCloseBtn,
  editor,
  onSwitchedAway: () => {
    overmapDialogEl.close();
    onModelChange();
    camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
    render();
  },
  onChange: notifyPossibleModelChange,
});

overmapToggleBtn.addEventListener('click', () => {
  editor.pauseInteraction();
  overmapView.show();
});

const fileIO = { openProject, saveProject, downloadOrPickSave, exportManyToDirectory };

const controller = new DocumentController({
  editor,
  fileIO,
  confirmDiscard,
  onStateChange: syncDocumentUI,
  onProjectReplaced: () => {
    if (overmapDialogEl.open) overmapDialogEl.close();
    onModelChange();
    camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
    render();
  },
  initialDocument: {
    documentState: initial.documentState,
    cleanSnapshot: initial.cleanSnapshot,
    dirty: initial.dirty,
  },
});

if (initial.restoreError === 'invalid-project') {
  controller.setStatus('Local draft could not be restored.');
  clearDraft();
}

// --------------------------------------------------------- draft scheduling

const DRAFT_DEBOUNCE_MS = 900;
let draftTimer = null;
let pendingEncodedDraft = null;
let lastStoredEncodedDraft = null;
let draftWriteFailedOnce = false;

function encodeDraft(draft) {
  return JSON.stringify({ text: draft.text, stem: draft.stem, dirty: draft.dirty });
}

function showDraftBadge(message) {
  draftBadge.textContent = message;
  draftBadge.hidden = false;
}

/** The actual localStorage write, run either after the debounce timer or
 * immediately via persistDraftNow(). Never touches fileHandle — draft
 * persistence only ever sees what captureDraft() exposes. */
function writeDraftNow() {
  clearTimeout(draftTimer);
  draftTimer = null;
  const draft = controller.captureDraft();
  const encoded = encodeDraft(draft);
  const ok = saveDraft({ ...draft, savedAt: Date.now() });
  pendingEncodedDraft = null;
  if (ok) {
    lastStoredEncodedDraft = encoded;
    showDraftBadge(
      `Draft saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    );
  } else if (!draftWriteFailedOnce) {
    draftWriteFailedOnce = true;
    showDraftBadge('Draft storage unavailable');
  }
}

/** Debounced scheduling for ordinary edits — deduplicates against both
 * the currently-pending and the last-actually-stored payload (ignoring
 * savedAt) so no-op interactions (selection clicks, panning, which call
 * notifyPossibleModelChange() on every pointer step) can't keep
 * rescheduling the timer and starve a real pending write. */
function scheduleDraftPersist() {
  const draft = controller.captureDraft();
  const encoded = encodeDraft(draft);
  if (encoded === pendingEncodedDraft || encoded === lastStoredEncodedDraft) return;
  pendingEncodedDraft = encoded;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(writeDraftNow, DRAFT_DEBOUNCE_MS);
}

/** Bypasses the debounce entirely — called right after New/Open/Save/Save
 * As succeed, since those change stem/dirty metadata the model-text
 * debounce wouldn't otherwise catch promptly (e.g. Save As changes the
 * stem but not the project JSON). */
function persistDraftNow() {
  writeDraftNow();
}

/** The one "something might have changed" signal: refreshes dirty state
 * and schedules a debounced draft write. Called from every point that
 * might have mutated the model — including plenty of no-ops (pans,
 * selections) grid.js's onChange callback doesn't distinguish from real
 * edits; the snapshot comparison in refreshDirty() and the payload
 * dedup in scheduleDraftPersist() are what absorb those, not the call
 * site. */
function notifyPossibleModelChange() {
  controller.refreshDirty();
  scheduleDraftPersist();
}

window.addEventListener('pagehide', persistDraftNow);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistDraftNow();
});

function warnBeforeUnload(event) {
  persistDraftNow();
  event.preventDefault();
  event.returnValue = true;
}

function syncBeforeUnloadListener() {
  window.removeEventListener('beforeunload', warnBeforeUnload);
  if (controller.dirty) window.addEventListener('beforeunload', warnBeforeUnload);
}

// -------------------------------------------------------------- geometry

/** The single geometry-sync path: rebuilds the grid DOM and updates
 * camera.cellW/cellH and the --cell-w/--cell-h CSS custom properties
 * whenever cols/rows/cellWidth/cellHeight differ from what's currently
 * built. */
function syncGeometry() {
  const plan = editor.plan;
  const proj = editor.project;
  // Set on every call, not gated behind needsRebuild below: unlike
  // cols/rows/cellWidth/cellHeight, a glyphScale-only change never
  // needs the grid DOM rebuilt — just this custom property refreshed.
  document.documentElement.style.setProperty('--glyph-scale', String(proj.glyphScale));
  const needsRebuild =
    gridHandle === null ||
    gridHandle.cols !== plan.cols ||
    gridHandle.rows !== plan.rows ||
    camera.cellW !== proj.cellWidth ||
    camera.cellH !== proj.cellHeight;
  if (!needsRebuild) return;
  camera.cellW = proj.cellWidth;
  camera.cellH = proj.cellHeight;
  gridHandle = buildGrid(worldGrid, plan.cols, plan.rows, proj.cellWidth, proj.cellHeight);
  document.documentElement.style.setProperty('--cell-w', `${proj.cellWidth}px`);
  document.documentElement.style.setProperty('--cell-h', `${proj.cellHeight}px`);
}

function applyCameraTransform() {
  worldGrid.style.transform = `translate(${camera.offsetX}px, ${camera.offsetY}px) scale(${camera.zoom})`;
}

const NICE_RULER_METERS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const MAX_RULER_PX = 100;

function pickRulerMeters(pixelsPerMeter) {
  let chosen = NICE_RULER_METERS[0];
  for (const meters of NICE_RULER_METERS) {
    if (meters * pixelsPerMeter <= MAX_RULER_PX) chosen = meters;
    else break;
  }
  return chosen;
}

function syncScaleRuler() {
  const proj = editor.project;
  if (!proj.showScale || proj.metersPerCell === null) {
    scaleRuler.hidden = true;
    return;
  }
  const pixelsPerMeter = (camera.cellW * camera.zoom) / proj.metersPerCell;
  const meters = pickRulerMeters(pixelsPerMeter);
  scaleRulerBar.style.width = `${meters * pixelsPerMeter}px`;
  scaleRulerLabel.textContent = `${meters} m`;
  scaleRuler.hidden = false;
}

function consumePendingFocusField() {
  const fieldName = editor.pendingFocusField;
  if (fieldName === null) return;
  editor.pendingFocusField = null;
  const el = fieldElements[fieldName];
  if (el !== undefined) el.focus();
}

function render() {
  redraw(gridHandle, editor.plan, {
    selectionCells: editor.selectionCells(),
    previewCells: editor.previewCells(),
  });
  applyCameraTransform();
  syncModeButtons();
  syncInfoPanel();
  syncStatus();
  syncScaleRuler();
  consumePendingFocusField();
}

/** Re-renders whichever view (normal editor or Overmap) is currently
 * visible — called after undo/redo, draft restoration, any map
 * mutation, and document replacement, so none of those need to know
 * which view is showing. */
function renderActiveView() {
  if (overmapDialogEl.open) {
    overmapView.render();
  } else {
    syncGeometry();
    render();
  }
}

function onModelChange() {
  notifyPossibleModelChange();
  renderActiveView();
}

/** Reacts to DocumentController's onStateChange — dirty/status/busy
 * transitions. Deliberately lighter than onModelChange(): no grid
 * rebuild or full render, just the document-level UI. */
function syncDocumentUI() {
  syncBeforeUnloadListener();
  syncTitle();
  syncFileMenuDisabled();
  syncStatus();
}

function syncTitle() {
  const marker = controller.dirty ? '* ' : '';
  document.title = `${marker}${controller.documentState.stem} — Planwright`;
}

function syncFileMenuDisabled() {
  for (const button of fileMenuButtons) button.disabled = controller.busy;
}

function isEditableTarget(target) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
  );
}

// --------------------------------------------------------- input: pointer

let spaceHeld = false;

syncGeometry();
syncDocumentUI();

attachPointerEvents(canvasWrap, camera, editor, onModelChange, {
  isPanModifierActive: () => spaceHeld,
});

camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
render();

/** Plain wheel pans vertically, Shift+wheel pans horizontally, Ctrl (or
 * a trackpad pinch, which browsers report as wheel + ctrlKey) zooms
 * toward the cursor — canvasWrap owns all wheel input outright (there's
 * no native scroll to fall back to, unlike the Overmap's #overmap-
 * container), so every branch calls preventDefault() unconditionally. */
canvasWrap.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    if (event.ctrlKey) {
      const rect = canvasWrap.getBoundingClientRect();
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      if (camera.zoomAt(event.clientX - rect.left, event.clientY - rect.top, factor)) render();
      return;
    }
    let dx = event.deltaX;
    let dy = event.deltaY;
    if (event.shiftKey && dx === 0) {
      // A plain wheel mouse has no horizontal axis at all — some
      // browsers remap its vertical delta into deltaX under Shift
      // themselves, but for the ones that don't, treat deltaY as the
      // horizontal amount instead, the same convention those browsers
      // apply natively for devices that do remap it.
      dx = dy;
      dy = 0;
    }
    camera.pan(-dx, -dy);
    onModelChange();
  },
  { passive: false },
);

canvasWrap.addEventListener('dblclick', (event) => {
  const rect = canvasWrap.getBoundingClientRect();
  const [x, y] = camera.screenToCell(event.clientX - rect.left, event.clientY - rect.top);
  const spot = editor.plan.transitionAt(x, y);
  if (spot === null) return;
  if (editor.travelToTransition(spot.id)) {
    onModelChange();
    camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
    render();
  } else {
    render(); // shows lastOutcome's rejection reason in the status bar
  }
});

// --------------------------------------------------------------- modes

for (const button of modeButtons) {
  button.addEventListener('click', () => {
    editor.setMode(button.dataset.mode);
    render();
  });
}

function syncModeButtons() {
  for (const button of modeButtons) {
    button.classList.toggle('active', button.dataset.mode === editor.mode);
  }
}

// ------------------------------------------------------- toolbar buttons

document.getElementById('undo-btn').addEventListener('click', () => {
  editor.undo();
  onModelChange();
});
document.getElementById('redo-btn').addEventListener('click', () => {
  editor.redo();
  onModelChange();
});
document.getElementById('delete-btn').addEventListener('click', () => {
  editor.deleteSelection();
  notifyPossibleModelChange();
  render();
});
document.getElementById('fit-btn').addEventListener('click', () => {
  camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
  render();
});

// -------------------------------------------------------- grid settings

wireGridSettingsDialog({
  dialog: gridSettingsDialogEl,
  form: document.getElementById('grid-settings-form'),
  openButton: document.getElementById('grid-settings-btn'),
  cancelButton: document.getElementById('gs-cancel'),
  squareCheckbox: document.getElementById('gs-square'),
  errorEl: document.getElementById('gs-error'),
  areaPreviewEl: document.getElementById('gs-area-preview'),
  fields: {
    cols: document.getElementById('gs-cols'),
    rows: document.getElementById('gs-rows'),
    cellWidth: document.getElementById('gs-cell-w'),
    cellHeight: document.getElementById('gs-cell-h'),
    metersPerCell: document.getElementById('gs-meters'),
    showScale: document.getElementById('gs-show-scale'),
    glyphScale: document.getElementById('gs-glyph-scale'),
  },
  editor,
  onApplied: () => {
    onModelChange();
    camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
    render();
  },
});

// ------------------------------------------------------------- file menu

document.addEventListener('click', (event) => {
  if (fileMenuEl.open && !fileMenuEl.contains(event.target)) fileMenuEl.open = false;
});
fileMenuEl.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    fileMenuEl.open = false;
  }
});

function closeFileMenu() {
  fileMenuEl.open = false;
}

document.getElementById('file-new').addEventListener('click', async () => {
  closeFileMenu();
  if (await controller.newDocument()) persistDraftNow();
});
document.getElementById('file-open').addEventListener('click', async () => {
  closeFileMenu();
  if (await controller.open()) persistDraftNow();
});
document.getElementById('file-save').addEventListener('click', async () => {
  closeFileMenu();
  if (await controller.save()) persistDraftNow();
});
document.getElementById('file-save-as').addEventListener('click', async () => {
  closeFileMenu();
  if (await controller.saveAs()) persistDraftNow();
});
document.getElementById('file-export-ascii').addEventListener('click', async () => {
  closeFileMenu();
  await controller.exportAscii();
});
document.getElementById('file-export-markdown').addEventListener('click', async () => {
  closeFileMenu();
  await controller.exportMarkdown();
});
document.getElementById('file-export-markdown-all').addEventListener('click', async () => {
  closeFileMenu();
  await controller.exportMarkdownAll();
});

// --------------------------------------------------------------- keyboard

const MODE_KEYS = {
  s: MODE_SELECT,
  b: MODE_ROOM,
  w: MODE_WALL,
  d: MODE_DOOR,
  t: MODE_TEXT,
  l: MODE_LOCATION,
  m: MODE_MEASURE,
  p: MODE_TRANSITION,
  u: MODE_PAINT,
  v: MODE_MULTISELECT,
};

window.addEventListener('keydown', (event) => {
  if (gridSettingsDialogEl.open) return;
  if (confirmDialogEl.open) return;
  if (fileMenuEl.open) return;
  if (isEditableTarget(event.target)) return;
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && key === 'o') {
    event.preventDefault();
    controller.open().then((ok) => {
      if (ok) persistDraftNow();
    });
    return;
  }
  if (mod && event.shiftKey && key === 's') {
    event.preventDefault();
    controller.saveAs().then((ok) => {
      if (ok) persistDraftNow();
    });
    return;
  }
  if (mod && key === 's') {
    event.preventDefault();
    controller.save().then((ok) => {
      if (ok) persistDraftNow();
    });
    return;
  }
  if (mod && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) editor.redo();
    else editor.undo();
    onModelChange();
    return;
  }
  if (mod && key === 'y') {
    event.preventDefault();
    editor.redo();
    onModelChange();
    return;
  }
  if (overmapDialogEl.open) return; // everything below is canvas/mode-only
  if (event.code === 'Space') {
    spaceHeld = true;
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    editor.deleteSelection();
    notifyPossibleModelChange();
    render();
    return;
  }
  if (mod && key === 'c') {
    event.preventDefault();
    editor.copySelectionToClipboard();
    return;
  }
  if (mod && key === 'v') {
    event.preventDefault();
    editor.startPendingPaste();
    render();
    return;
  }
  if (event.key === 'Escape' && editor.pendingPaste !== null) {
    event.preventDefault();
    editor.cancelPendingPaste();
    render();
    return;
  }
  if (key === 'f' && !mod) {
    camera.fit(editor.plan.cols, editor.plan.rows, canvasWrap.clientWidth, canvasWrap.clientHeight);
    render();
    return;
  }
  if (event.key === 'PageDown' && !mod) {
    event.preventDefault();
    if (editor.cycleMap(1)) render();
    return;
  }
  if (event.key === 'PageUp' && !mod) {
    event.preventDefault();
    if (editor.cycleMap(-1)) render();
    return;
  }
  if (key in MODE_KEYS && !mod) {
    editor.setMode(MODE_KEYS[key]);
    render();
  }
});
window.addEventListener('keyup', (event) => {
  if (isEditableTarget(event.target)) return;
  if (event.code === 'Space') spaceHeld = false;
});

// -------------------------------------------------------------- info panel

/** Add a code-configurable heading whose line never crosses its label. */
function addPaletteSeparator(container, text, variant) {
  const config = PALETTE_SEPARATOR_CONFIG[variant];
  const separator = document.createElement('div');
  separator.className = `palette-separator palette-separator-${variant}`;
  separator.dataset.labelAlign = config.labelAlign;
  separator.dataset.linePosition = config.linePosition;
  separator.style.setProperty('--separator-thickness', `${config.thickness}px`);

  const before = document.createElement('span');
  before.className = 'palette-separator-line palette-separator-line-before';
  const label = document.createElement('span');
  label.className = 'palette-separator-label';
  label.textContent = text;
  const after = document.createElement('span');
  after.className = 'palette-separator-line palette-separator-line-after';
  separator.append(before, label, after);
  container.appendChild(separator);
}

/** Render every palette and group in one continuous, wrapping list. */
function buildCategorizedPalette(container, palettes, addSymbolButton) {
  for (const palette of palettes) {
    addPaletteSeparator(container, palette.name, 'palette');
    for (const group of palette.groups) {
      if (group.name !== null) addPaletteSeparator(container, group.name, 'group');
      const row = document.createElement('div');
      row.className = 'paint-symbols';
      for (const symbol of group.symbols) addSymbolButton(row, symbol);
      container.appendChild(row);
    }
  }
}

/** Rebuild the sidebar with every Brush palette in one scrolling list. */
/** `displayChar` is what the button shows/is titled; `paintChar` is what
 * it actually sets editor.paintChar to when clicked — distinct for the
 * Eraser, which displays "⌫" but sets an empty paintChar (erase),
 * never literally stamps a "⌫" glyph. */
function addPaintSymbolButton(container, displayChar, title, paintChar = displayChar) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'paint-symbol-btn';
  button.title = title;
  button.textContent = displayChar;
  button.dataset.char = paintChar;
  button.addEventListener('click', () => {
    editor.setPaintChar(paintChar);
    syncPaintPaletteSelection();
  });
  container.appendChild(button);
  return button;
}

function buildPaintPalette() {
  infoPanel.textContent = '';
  for (const key of Object.keys(fieldElements)) delete fieldElements[key];

  const eraserRow = document.createElement('div');
  eraserRow.className = 'paint-symbols';
  addPaintSymbolButton(eraserRow, '⌫', 'Eraser — clears a painted cell', '');
  infoPanel.appendChild(eraserRow);
  buildCategorizedPalette(infoPanel, PAINT_PALETTES, (row, { char, title }) =>
    addPaintSymbolButton(row, char, title),
  );
  syncPaintPaletteSelection();
}

function syncPaintPaletteSelection() {
  for (const button of infoPanel.querySelectorAll('.paint-symbol-btn')) {
    button.classList.toggle('active', button.dataset.char === editor.paintChar);
  }
}

/** The sidebar shown in Wall mode — a "Line style" picker (Single/Double)
 * for the next standalone segment. Rooms expose this setting as part of
 * their ordinary selected-object panel instead.
 * Reuses the Brush palette's small-square-button styling (same CSS
 * classes) rather than introducing a near-duplicate widget. Like
 * buildPaintPalette(), this replaces the whole info panel — whatever's
 * currently selected keeps its own fields once you switch back to
 * Select mode, this is just not the place they're shown. */
function buildDrawStylePanel() {
  infoPanel.textContent = '';
  for (const key of Object.keys(fieldElements)) delete fieldElements[key];

  const label = document.createElement('label');
  label.textContent = 'Line style';
  infoPanel.appendChild(label);

  const row = document.createElement('div');
  row.className = 'paint-symbols';
  addDrawStyleButton(row, 'single', '─', 'Single line');
  addDrawStyleButton(row, 'double', '═', 'Double line');
  infoPanel.appendChild(row);
  syncDrawStyleSelection();
}

function addDrawStyleButton(container, style, displayChar, title) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'paint-symbol-btn';
  button.title = title;
  button.textContent = displayChar;
  button.dataset.style = style;
  button.addEventListener('click', () => {
    editor.setDrawStyle(style);
    syncDrawStyleSelection();
  });
  container.appendChild(button);
  return button;
}

function syncDrawStyleSelection() {
  for (const button of infoPanel.querySelectorAll('.paint-symbol-btn[data-style]')) {
    button.classList.toggle('active', button.dataset.style === editor.drawStyle);
  }
}

const MULTISELECT_FILTER_CATEGORIES = [
  ['room', 'Rooms'],
  ['segment', 'Walls'],
  ['note', 'Notes'],
  ['transition', 'Transitions'],
  ['location', 'Locations'],
  ['door', 'Doors'],
  ['paint', 'Painted symbols'],
];

/** The sidebar shown in Multi-select mode — a checkbox per selectable
 * category (all checked by default) plus Select All/None, replacing
 * the whole info panel exactly like buildPaintPalette()/
 * buildDrawStylePanel() already do for their own modes. */
function buildMultiSelectFilterPanel() {
  infoPanel.textContent = '';
  for (const key of Object.keys(fieldElements)) delete fieldElements[key];

  const actions = document.createElement('div');
  actions.className = 'multiselect-filter-actions';
  const selectAllBtn = document.createElement('button');
  selectAllBtn.type = 'button';
  selectAllBtn.className = 'sidebar-btn';
  selectAllBtn.textContent = 'Select All';
  selectAllBtn.addEventListener('click', () => {
    for (const [kind] of MULTISELECT_FILTER_CATEGORIES) editor.setMultiSelectFilter(kind, true);
    syncMultiSelectFilterPanel();
  });
  const selectNoneBtn = document.createElement('button');
  selectNoneBtn.type = 'button';
  selectNoneBtn.className = 'sidebar-btn';
  selectNoneBtn.textContent = 'Select None';
  selectNoneBtn.addEventListener('click', () => {
    for (const [kind] of MULTISELECT_FILTER_CATEGORIES) editor.setMultiSelectFilter(kind, false);
    syncMultiSelectFilterPanel();
  });
  actions.append(selectAllBtn, selectNoneBtn);
  infoPanel.appendChild(actions);

  for (const [kind, displayName] of MULTISELECT_FILTER_CATEGORIES) {
    const row = document.createElement('label');
    row.className = 'multiselect-filter-row';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.filterKind = kind;
    checkbox.addEventListener('change', () => {
      editor.setMultiSelectFilter(kind, checkbox.checked);
    });
    row.append(checkbox, document.createTextNode(displayName));
    infoPanel.appendChild(row);
  }
  syncMultiSelectFilterPanel();
}

function syncMultiSelectFilterPanel() {
  for (const checkbox of infoPanel.querySelectorAll('input[data-filter-kind]')) {
    checkbox.checked = editor.multiSelectFilter[checkbox.dataset.filterKind];
  }
}

/** Build the Location object's marker-symbol field as the same compact
 * categorized glyph grid used by the Brush. The glyph buttons are the
 * visible control; `valueControl` is a hidden ordinary field element so
 * the existing declarative applyField path can remain unchanged. */
function buildSymbolPaletteControl(field, valueControl) {
  const container = document.createElement('div');
  container.className = 'symbol-palette-field';

  const groupsHost = document.createElement('div');
  groupsHost.className = 'symbol-palette-groups';
  container.appendChild(groupsHost);

  function syncSelection() {
    for (const button of groupsHost.querySelectorAll('[data-symbol]')) {
      button.classList.toggle('active', button.dataset.symbol === valueControl.value);
    }
  }

  buildCategorizedPalette(groupsHost, field.palettes, (row, { char, title }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'paint-symbol-btn';
    button.textContent = char;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.dataset.symbol = char;
    button.addEventListener('click', () => {
      valueControl.value = char;
      syncSelection();
      handleFieldEdit();
    });
    row.appendChild(button);
  });
  syncSelection();
  container._syncSymbolSelection = syncSelection;
  return container;
}

function syncSymbolPaletteSelection() {
  const container = infoPanel.querySelector('.symbol-palette-field');
  if (container !== null) container._syncSymbolSelection();
}

function buildRoomFacts() {
  const section = document.createElement('section');
  section.className = 'object-facts';
  const title = document.createElement('h3');
  title.textContent = 'Room facts';
  section.appendChild(title);
  for (const label of ['Total size', 'Interior size', 'Total area', 'Interior area', 'Doors']) {
    const row = document.createElement('div');
    row.className = 'object-fact-row';
    row.dataset.roomFact = label;
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('strong');
    row.appendChild(name);
    row.appendChild(value);
    section.appendChild(row);
  }
  infoPanel.appendChild(section);
}

function syncRoomFacts() {
  if (editor.selection === null || editor.selection[0] !== 'room') return;
  const room = editor.plan.getRoom(editor.selection[1]);
  if (room === null) return;
  for (const { label, value } of roomMetricRows(editor.plan, room, editor.project.metersPerCell)) {
    const row = infoPanel.querySelector(`[data-room-fact="${label}"]`);
    const valueEl = row?.querySelector('strong');
    if (valueEl !== null && valueEl !== undefined) valueEl.textContent = value;
  }
}

function buildLocationNeighbors() {
  const section = document.createElement('section');
  section.className = 'location-neighbors';
  const title = document.createElement('h3');
  title.textContent = 'Nearest locations';
  section.appendChild(title);
  const list = document.createElement('ol');
  list.className = 'location-neighbor-list';
  section.appendChild(list);
  infoPanel.appendChild(section);
}

function syncLocationNeighbors() {
  const list = infoPanel.querySelector('.location-neighbor-list');
  if (list === null || editor.selection?.[0] !== 'location') return;
  const location = editor.plan.getLocation(editor.selection[1]);
  if (location === null) return;

  list.textContent = '';
  const rows = nearestLocationRows(editor.plan, location, editor.project.metersPerCell, 5);
  if (rows.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'text-dim';
    empty.textContent = 'No other locations.';
    list.appendChild(empty);
    return;
  }

  for (const { name, tiles, meters } of rows) {
    const item = document.createElement('li');
    const nameEl = document.createElement('span');
    nameEl.textContent = name;
    const distance = document.createElement('strong');
    const scaled = meters === null ? '' : ` / ${formatMeasurementNumber(meters)} m`;
    distance.textContent = `${formatMeasurementNumber(tiles)} tiles${scaled}`;
    item.append(nameEl, distance);
    list.appendChild(item);
  }
}

function buildFieldElements() {
  infoPanel.textContent = '';
  for (const key of Object.keys(fieldElements)) delete fieldElements[key];
  if (editor.mode === MODE_PAINT) return buildPaintPalette();
  if (editor.mode === MODE_WALL) return buildDrawStylePanel();
  if (editor.mode === MODE_MULTISELECT) return buildMultiSelectFilterPanel();
  if (editor.selection === null) {
    const empty = document.createElement('p');
    empty.className = 'text-dim';
    empty.textContent = 'Nothing selected.';
    infoPanel.appendChild(empty);
    return;
  }
  const spec = fieldSpecFor(editor.selection[0]);
  if (spec === null) {
    const note = document.createElement('p');
    note.className = 'text-dim';
    note.textContent = 'This object has no editable fields.';
    infoPanel.appendChild(note);
    return;
  }
  for (const field of spec.fields) {
    if (editor.selection[0] === 'location' && field.name === 'symbol') {
      buildLocationNeighbors();
    }
    const label = document.createElement('label');
    label.textContent = field.label ?? field.name;
    let control;
    if (field.control === 'symbol-palette') {
      control = document.createElement('input');
      control.type = 'hidden';
      control.dataset.field = field.name;
      const values = editor.fieldValues();
      control.value = values?.[field.name] ?? '';
      infoPanel.appendChild(label);
      infoPanel.appendChild(buildSymbolPaletteControl(field, control));
      infoPanel.appendChild(control);
      fieldElements[field.name] = control;
      continue;
    } else if (field.control === 'select') {
      control = document.createElement('select');
      if (field.options !== undefined) {
        for (const { value, label: optionLabel } of field.options) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = optionLabel;
          control.appendChild(option);
        }
      } else {
        const blankOption = document.createElement('option');
        blankOption.value = '';
        blankOption.textContent = '— none —';
        control.appendChild(blankOption);
        for (const name of editor.project.mapNames()) {
          if (name === editor.plan.name) continue;
          const option = document.createElement('option');
          option.value = name;
          option.textContent = name;
          control.appendChild(option);
        }
      }
    } else if (field.control === 'textarea') {
      control = document.createElement('textarea');
    } else {
      control = document.createElement('input');
    }
    control.dataset.field = field.name;
    infoPanel.appendChild(label);
    infoPanel.appendChild(control);
    fieldElements[field.name] = control;
  }
  if (editor.selection[0] === 'transition') buildTransitionExtras();
  if (editor.selection[0] === 'room') buildRoomFacts();
}

/** Adds the invalid-target select option (preserving an imported/stale
 * value that isn't a real other map, rather than letting it silently
 * disappear), the inline warning, and the "Go to map" action — all
 * specific to a selected transition. */
function buildTransitionExtras() {
  const spot = editor.plan.getTransition(editor.selection[1]);
  if (spot === null) return;
  const status = transitionTargetStatus(editor.project, editor.plan, spot);
  const targetSelect = fieldElements.target;
  if (targetSelect !== undefined && (status.status === 'missing' || status.status === 'self')) {
    const invalidOption = document.createElement('option');
    invalidOption.value = spot.target;
    invalidOption.textContent =
      status.status === 'missing' ? `Missing: ${spot.target}` : `Self: ${spot.target}`;
    invalidOption.disabled = true;
    targetSelect.appendChild(invalidOption);
  }
  if (status.status !== 'ok') {
    const warning = document.createElement('p');
    warning.className = 'error-text';
    warning.textContent = status.message;
    infoPanel.appendChild(warning);
  }
  const goToButton = document.createElement('button');
  goToButton.type = 'button';
  goToButton.className = 'sidebar-btn';
  goToButton.textContent = 'Go to map';
  goToButton.disabled = status.status !== 'ok';
  goToButton.addEventListener('click', () => {
    if (editor.travelToTransition(spot.id)) {
      onModelChange();
      camera.fit(
        editor.plan.cols,
        editor.plan.rows,
        canvasWrap.clientWidth,
        canvasWrap.clientHeight,
      );
      render();
    } else {
      render();
    }
  });
  infoPanel.appendChild(goToButton);
}

function syncInfoPanel() {
  const key =
    editor.mode === MODE_PAINT
      ? 'paint'
      : editor.mode === MODE_WALL
        ? 'draw-style:WALL'
        : editor.mode === MODE_MULTISELECT
          ? 'multiselect'
          : editor.selection
            ? `${editor.selection.join(':')}:${editor.project.mapNames().join(',')}`
            : null;
  if (key !== currentSelectionKey) {
    currentSelectionKey = key;
    buildFieldElements();
  }
  if (editor.mode === MODE_PAINT || editor.mode === MODE_WALL || editor.mode === MODE_MULTISELECT)
    return;
  if (!editor.isFieldSessionOpen) {
    const values = editor.fieldValues();
    if (values !== null) {
      for (const [field, value] of Object.entries(values)) {
        const el = fieldElements[field];
        if (el !== undefined && el.value !== value) el.value = value;
      }
      syncSymbolPaletteSelection();
    }
  }
  syncRoomFacts();
  syncLocationNeighbors();
}

infoPanel.addEventListener('focusin', () => editor.focusField());
infoPanel.addEventListener('focusout', () => {
  setTimeout(() => {
    if (!infoPanel.contains(document.activeElement)) {
      editor.blurField();
      render();
    }
  }, 0);
});

function handleFieldEdit() {
  // Tool-specific panels contain controls for placement defaults, not the
  // selected object's FIELD_SPEC. Their own listeners handle those values;
  // never interpret a bubbled tool-panel event as an empty model update.
  if (editor.mode === MODE_PAINT || editor.mode === MODE_WALL) {
    return;
  }
  const values = {};
  for (const [field, element] of Object.entries(fieldElements)) values[field] = element.value;
  const result = editor.applyField(values);
  if (!result.ok) {
    const reverted = editor.fieldValues();
    if (reverted !== null) {
      for (const [field, value] of Object.entries(reverted)) {
        if (fieldElements[field] !== undefined) fieldElements[field].value = value;
      }
    }
  }
  syncGeometry();
  notifyPossibleModelChange();
  render();
}

infoPanel.addEventListener('input', handleFieldEdit);
infoPanel.addEventListener('change', handleFieldEdit);
infoPanel.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    editor.cancelField();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    render();
  }
});

// ----------------------------------------------------------------- status

function syncStatus() {
  const ruler =
    editor.measurement === null
      ? null
      : measurementSummary(
          editor.measurement.start,
          editor.measurement.end,
          editor.project.metersPerCell,
        );
  const selectedLocation =
    editor.selection?.[0] === 'location' ? editor.plan.getLocation(editor.selection[1]) : null;
  const location =
    selectedLocation === null
      ? null
      : locationStatusSummary(editor.plan, selectedLocation, editor.project.metersPerCell, 5);
  const primary =
    ruler ||
    location ||
    controller.status ||
    editor.lastOutcome ||
    `Mode: ${editor.mode} · Canvas ${editor.plan.cols}x${editor.plan.rows}`;
  const fullStatus = controller.dirty ? `${primary} · * unsaved changes` : primary;
  statusText.textContent = fullStatus;
  statusText.title = fullStatus;
}
